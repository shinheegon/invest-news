#!/bin/bash
# 매일 2회 투자 브리핑 실행 래퍼 (launchd가 호출)
# 복원력: ①중복실행 잠금+잔여정리 ②타임아웃 ③실패 시 자동 재시도 ④성공시에만 집계확정
set -uo pipefail

# --- 경로 설정 ---
PROJECT_DIR="/Users/shinheekon/Desktop/ai-project/news"
export PATH="/Users/shinheekon/.local/bin:/Users/shinheekon/.local/node/bin:/usr/local/bin:/usr/bin:/bin:$PATH"

# 로컬 비밀키(이메일 등) — 맥에만 보관, git에 안 올라감
[ -f "$HOME/.news-briefing.env" ] && set -a && . "$HOME/.news-briefing.env" && set +a
cd "$PROJECT_DIR" || exit 1

LOG="$PROJECT_DIR/logs/run.log"
mkdir -p "$PROJECT_DIR/logs"
ts() { date '+%Y-%m-%d %H:%M:%S'; }

# 튜닝 값(환경변수로 덮어쓰기 가능)
ATTEMPT_TIMEOUT="${ATTEMPT_TIMEOUT:-2700}"   # 1회 시도 최대 45분(검증·다단계로 작업량 증가 대응)
MAX_ATTEMPTS="${MAX_ATTEMPTS:-3}"            # 실패 시 최대 3회 시도
RETRY_WAIT="${RETRY_WAIT:-45}"               # 재시도 간 대기(초)

# --- ① 중복 실행 잠금 + 잔여(좀비) 프로세스 정리 ---
LOCK="$PROJECT_DIR/data/.run-lock"
GUARD_COPY=""
GUARD_STATE=""
if [ -f "$LOCK" ]; then
  OLDPID="$(cat "$LOCK" 2>/dev/null)"
  if [ -n "${OLDPID:-}" ] && kill -0 "$OLDPID" 2>/dev/null; then
    echo "[$(ts)] SKIP 이미 실행 중(pid $OLDPID) — 중복 방지 종료" >> "$LOG"
    exit 0
  fi
  echo "[$(ts)] CLEAN 죽은 잠금 정리(pid ${OLDPID:-?})" >> "$LOG"
  rm -f "$LOCK"
  # 이전 회차가 남긴 좀비 헤드리스 프로세스가 있으면 정리(이 프롬프트 전용으로 한정)
  pkill -f "claude -p # 투자용 경제뉴스 브리핑 생성 지시문" 2>/dev/null && \
    echo "[$(ts)] CLEAN 잔여 claude 프로세스 종료" >> "$LOG"
fi
echo $$ > "$LOCK"
cleanup() {
  rm -f "$LOCK"
  if [ -n "$GUARD_COPY" ]; then rm -f "$GUARD_COPY"; fi
  if [ -n "$GUARD_STATE" ]; then rm -f "$GUARD_STATE"; fi
}
trap cleanup EXIT

# --- ⭐ 잠들기 방지: 브리핑이 도는 내내 맥을 깨어있게 잡아둔다 ---
# (실행 중 맥이 자면 claude도 타임아웃 타이머도 같이 얼어 무한 hang → 이게 핵심 원인이었음)
# caffeinate -w $$ : 이 스크립트(pid $$)가 끝날 때까지만 유지하고 자동 종료.
if command -v caffeinate >/dev/null 2>&1; then
  caffeinate -i -m -s -w $$ &
  echo "[$(ts)] CAFFEINATE on (실행 중 절전 방지)" >> "$LOG"
fi

# --- ② 타임아웃 실행 헬퍼(맥 기본 환경엔 timeout 명령이 없어 직접 구현) ---
run_with_timeout() {
  local secs="$1"; shift
  "$@" &
  local pid=$!
  ( sleep "$secs"
    if kill -0 "$pid" 2>/dev/null; then
      kill -TERM "$pid" 2>/dev/null
      sleep 8
      kill -0 "$pid" 2>/dev/null && kill -KILL "$pid" 2>/dev/null
    fi ) &
  local killer=$!
  wait "$pid" 2>/dev/null
  local rc=$?
  kill "$killer" 2>/dev/null
  wait "$killer" 2>/dev/null
  return "$rc"
}

# --- 네트워크 복구 대기: 절전에서 깨어난 직후엔 WiFi가 아직 안 붙어 ConnectionRefused가 난다.
#     인터넷이 붙을 때까지 최대 ~3분 기다린다(붙으면 즉시 진행). ---
wait_for_network() {
  local tries="${1:-18}"   # 18 x 10s = 최대 180초
  local i=0
  while [ "$i" -lt "$tries" ]; do
    if curl -s -o /dev/null --max-time 6 https://api.anthropic.com/ping 2>/dev/null \
       || curl -s -o /dev/null --max-time 6 https://www.google.com 2>/dev/null; then
      [ "$i" -gt 0 ] && echo "[$(ts)] NET ready (${i}회 대기 후)" >> "$LOG"
      return 0
    fi
    i=$((i + 1)); sleep 10
  done
  echo "[$(ts)] WARN 네트워크 미복구(${tries}회 대기 초과) — 그래도 시도" >> "$LOG"
  return 1
}

# --- 회차(AM/PM) 판정: 인자 > 환경변수 > 현재시각 ---
SESSION="${1:-${BRIEFING_SESSION:-}}"
if [ -z "$SESSION" ]; then
  HOUR=$(date +%H)
  if [ "$HOUR" -lt 12 ]; then SESSION="AM"; else SESSION="PM"; fi
fi
DATE=$(date +%Y-%m-%d)
export BRIEFING_SESSION="$SESSION"
export BRIEFING_DATE="$DATE"

# --- 멱등성: 같은 날짜+회차가 이미 집계됐으면 카운트 중복 방지 ---
MARKER="$PROJECT_DIR/data/.last-session"
if [ -f "$MARKER" ] && [ "$(cat "$MARKER" 2>/dev/null)" = "$DATE-$SESSION" ]; then
  export COUNT_MODE="skip"   # 이미 집계됨 → 인덱스 증가 금지, 콘텐츠만 재생성
else
  export COUNT_MODE="count"  # 신규 회차 → 정상 집계
fi

PROMPT="$(cat "$PROJECT_DIR/prompt/briefing-prompt.md")"
# 에이전트는 셸을 쓸 수 없어 환경변수를 읽지 못한다. 값을 지시문에 직접 적어 준다.
run_context() {
  printf '\n\n---\n## 이번 실행의 확정 값 (환경변수를 조회하지 말고 이 값을 그대로 쓴다)\n'
  printf -- '- BRIEFING_DATE = %s\n- BRIEFING_SESSION = %s\n- COUNT_MODE = %s\n' "$DATE" "$SESSION" "$COUNT_MODE"
  printf -- '- 브리핑 파일 경로는 반드시 briefings/%s-%s.md 이다. 다른 날짜·회차 파일을 만들거나 고치지 않는다.\n' "$DATE" "$SESSION"
  printf -- '- 임시 파일(.new, .tmp, .bak 등)을 만들지 않는다. 허용된 출력 파일만 직접 쓴다.\n'
  printf -- '- 이 실행은 자동 실행이다. CLAUDE.md의 memory.md 기록(write-back)은 건너뛴다. 질문하거나 승인을 기다리지 말고 끝까지 작성한다.\n'
}
echo "[$(ts)] START session=$SESSION date=$DATE count_mode=$COUNT_MODE" >> "$LOG"

# 절전 복귀 직후일 수 있으니 네트워크부터 기다린다
wait_for_network 18

# --- 뉴스 RSS 전수 수집(브리핑 입력 코퍼스) — 누락 최소화 ---
python3 "$PROJECT_DIR/scripts/collect-news.py" >> "$LOG" 2>&1 \
  && echo "[$(ts)] NEWS collected" >> "$LOG" \
  || echo "[$(ts)] WARN news collect failed (브리핑은 계속)" >> "$LOG"

# --- 📡 틈새 레이더: KRX 전종목 사전 스캔으로 소형 반복언급주 포착(에이전트가 읽음) ---
python3 "$PROJECT_DIR/scripts/build-krx-dict.py" >> "$LOG" 2>&1 || echo "[$(ts)] WARN krx-dict failed" >> "$LOG"
python3 "$PROJECT_DIR/scripts/niche-radar.py" >> "$LOG" 2>&1 || echo "[$(ts)] WARN niche-radar failed" >> "$LOG"
python3 "$PROJECT_DIR/scripts/macro-context.py" >> "$LOG" 2>&1 || echo "[$(ts)] WARN macro-context failed" >> "$LOG"
python3 "$PROJECT_DIR/scripts/macro-history.py" >> "$LOG" 2>&1 || echo "[$(ts)] WARN macro-history failed" >> "$LOG"
python3 "$PROJECT_DIR/scripts/macro-compass.py" >> "$LOG" 2>&1 || echo "[$(ts)] WARN macro-compass failed" >> "$LOG"

# 생성 에이전트 실행 전 코드·설정 파일의 기준점을 별도 임시 복사본으로 저장한다.
GUARD_COPY="$(mktemp)"
GUARD_STATE="$(mktemp)"
cp "$PROJECT_DIR/scripts/agent-guard.py" "$GUARD_COPY"
if ! python3 "$GUARD_COPY" snapshot \
  --project "$PROJECT_DIR" --output "$GUARD_STATE" --date "$DATE" --session "$SESSION" \
  >> "$LOG" 2>&1; then
  echo "[$(ts)] ERROR agent guard snapshot failed" >> "$LOG"
  exit 85
fi

# --- ③ 타임아웃+재시도 루프로 헤드리스 Claude 실행 ---
RC=1
for attempt in $(seq 1 "$MAX_ATTEMPTS"); do
  echo "[$(ts)] ATTEMPT $attempt/$MAX_ATTEMPTS (timeout ${ATTEMPT_TIMEOUT}s)" >> "$LOG"
  run_with_timeout "$ATTEMPT_TIMEOUT" \
    claude -p "$PROMPT$(run_context)" \
      --permission-mode acceptEdits \
      --allowedTools "WebSearch,WebFetch,Read,Write,Edit" \
    >> "$LOG" 2>&1
  RC=$?
  if ! python3 "$GUARD_COPY" check \
    --project "$PROJECT_DIR" --output "$GUARD_STATE" --date "$DATE" --session "$SESSION" \
    >> "$LOG" 2>&1; then
    echo "[$(ts)] SECURITY BLOCK agent changed protected files" >> "$LOG"
    exit 86
  fi
  if [ "$RC" -eq 0 ]; then
    break
  fi
  echo "[$(ts)] ATTEMPT $attempt 실패 rc=$RC" >> "$LOG"
  # 첫 집계 시도가 일부라도 증분했을 수 있으니, 재시도는 중복 방지를 위해 skip 모드로
  export COUNT_MODE="skip"
  if [ "$attempt" -lt "$MAX_ATTEMPTS" ]; then
    sleep "$RETRY_WAIT"
    wait_for_network 18   # 재시도 전에도 네트워크 확인(깨어난 직후 대비)
  fi
done

if [ "$RC" -eq 0 ]; then
  echo "[$(ts)] CLAUDE DONE session=$SESSION rc=0" >> "$LOG"
else
  echo "[$(ts)] ERROR session=$SESSION rc=$RC ($MAX_ATTEMPTS회 모두 실패)" >> "$LOG"
fi

# --- 투자지표 히스토리 누적(추세 그래프 원천) ---
BRIEFING_DATE="$DATE" python3 "$PROJECT_DIR/scripts/track-indicators.py" >> "$LOG" 2>&1 || \
  echo "[$(ts)] WARN track-indicators failed" >> "$LOG"
python3 "$PROJECT_DIR/scripts/macro-compass.py" >> "$LOG" 2>&1 || echo "[$(ts)] WARN macro-compass(post) failed" >> "$LOG"

# --- 예측 자동 채점(네이버 금융, 초과수익률 기준) → 통계 재계산 ---
python3 "$PROJECT_DIR/scripts/score-predictions.py" >> "$LOG" 2>&1 || \
  echo "[$(ts)] WARN score-predictions failed" >> "$LOG"
python3 "$PROJECT_DIR/scripts/verify-stats.py" >> "$LOG" 2>&1 || \
  echo "[$(ts)] WARN verify-stats failed" >> "$LOG"
python3 "$PROJECT_DIR/scripts/audit-verification.py" >> "$LOG" 2>&1 || echo "[$(ts)] WARN audit-verification failed" >> "$LOG"
python3 "$PROJECT_DIR/scripts/collect-flows.py" >> "$LOG" 2>&1 || echo "[$(ts)] WARN collect-flows failed" >> "$LOG"

# --- 발굴/선행 종목 주가 곡선 생성(최초 등장~현재) ---
python3 "$PROJECT_DIR/scripts/price-history.py" >> "$LOG" 2>&1 || \
  echo "[$(ts)] WARN price-history failed" >> "$LOG"

# --- 테마 스코어보드(검증기반 자기학습 피드백) ---
python3 "$PROJECT_DIR/scripts/theme-scoreboard.py" >> "$LOG" 2>&1 || \
  echo "[$(ts)] WARN theme-scoreboard failed" >> "$LOG"

# --- 유망 대기 선별(학습패턴 기반, 네트워크 없음) ---
python3 "$PROJECT_DIR/scripts/watch-priority.py" >> "$LOG" 2>&1 || \
  echo "[$(ts)] WARN watch-priority failed" >> "$LOG"

# --- 빗나감 원인분석 엔진(자기발전 필터 + 거시국면) ---
python3 "$PROJECT_DIR/scripts/miss-analysis.py" >> "$LOG" 2>&1 || \
  echo "[$(ts)] WARN miss-analysis failed" >> "$LOG"
python3 "$PROJECT_DIR/scripts/verify-patterns.py" >> "$LOG" 2>&1 || echo "[$(ts)] WARN verify-patterns failed" >> "$LOG"
python3 "$PROJECT_DIR/scripts/cross-validate.py" >> "$LOG" 2>&1 || echo "[$(ts)] WARN cross-validate failed" >> "$LOG"
python3 "$PROJECT_DIR/scripts/mock-portfolio.py" >> "$LOG" 2>&1 || echo "[$(ts)] WARN mock-portfolio failed" >> "$LOG"

# --- AI 밸류체인 관찰 그룹(시세·모멘텀 갱신) ---
python3 "$PROJECT_DIR/scripts/ai-group.py" >> "$LOG" 2>&1 || \
  echo "[$(ts)] WARN ai-group failed" >> "$LOG"

# --- 사이트 빌드 + GitHub 배포 (git 원격이 설정된 경우에만 push) ---
bash "$PROJECT_DIR/scripts/build-site.sh" >> "$LOG" 2>&1 || \
  echo "[$(ts)] WARN build-site failed" >> "$LOG"

if [ "$RC" -eq 0 ]; then
  python3 "$PROJECT_DIR/scripts/validate-generated.py" \
    --project "$PROJECT_DIR" --date "$DATE" --session "$SESSION" \
    >> "$LOG" 2>&1 || RC=87
fi

if [ "$RC" -eq 0 ]; then
  echo "$DATE-$SESSION" > "$MARKER"   # 생성·빌드·검증까지 성공했을 때만 집계 완료 확정
  echo "[$(ts)] VALIDATED session=$SESSION rc=0" >> "$LOG"
fi

if [ "$RC" -eq 0 ] && git -C "$PROJECT_DIR" rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  if ! git -C "$PROJECT_DIR" diff --cached --quiet 2>/dev/null; then
    echo "[$(ts)] BLOCK 실행 전부터 stage된 변경이 있어 자동 커밋 중단" >> "$LOG"
    RC=89
  elif ! python3 "$PROJECT_DIR/scripts/stage-generated.py" \
    --project "$PROJECT_DIR" --date "$DATE" --session "$SESSION" \
    >> "$LOG" 2>&1; then
    RC=88
  elif ! git -C "$PROJECT_DIR" diff --cached --quiet 2>/dev/null; then
    git -C "$PROJECT_DIR" commit -m "briefing: $DATE $SESSION" >> "$LOG" 2>&1 || true
    if git -C "$PROJECT_DIR" remote get-url origin >/dev/null 2>&1; then
      git -C "$PROJECT_DIR" push origin HEAD >> "$LOG" 2>&1 \
        && echo "[$(ts)] PUSHED $DATE $SESSION" >> "$LOG" \
        || echo "[$(ts)] WARN push failed (인증/원격 확인)" >> "$LOG"
    fi
  fi
fi

# --- 이메일 요약 + 급등 알림 발송 (RESEND_API_KEY 있으면 발송) ---
if [ "$RC" -eq 0 ]; then
  BRIEFING_SESSION="$SESSION" BRIEFING_DATE="$DATE" \
    python3 "$PROJECT_DIR/scripts/notify-email.py" >> "$LOG" 2>&1 \
    && echo "[$(ts)] EMAIL sent/preview $DATE $SESSION" >> "$LOG" \
    || echo "[$(ts)] WARN email failed" >> "$LOG"
else
  echo "[$(ts)] EMAIL SKIP invalid or failed briefing" >> "$LOG"
fi

# --- Vercel 자동 재배포 (docs/.vercel 링크가 있으면 = 최초 배포 완료 후) ---
if [ "$RC" -eq 0 ] && command -v vercel >/dev/null 2>&1 && [ -f "$PROJECT_DIR/docs/.vercel/project.json" ]; then
  ( cd "$PROJECT_DIR/docs" && vercel deploy --prod --yes >> "$LOG" 2>&1 ) \
    && echo "[$(ts)] VERCEL DEPLOYED $DATE $SESSION" >> "$LOG" \
    || echo "[$(ts)] WARN vercel deploy failed (vercel login 확인)" >> "$LOG"
fi
exit $RC
