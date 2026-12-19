#!/usr/bin/env python3
# 투자지표 히스토리 누적기 — 브리핑이 만든 market-indicators.json(현재값)을
# 날짜별 시계열 market-history.json에 upsert 한다. 추세 그래프의 원천.
# 결정적(숫자 파싱)으로 처리 — LLM 불필요. 표준 라이브러리만.
import json, os, re
from datetime import datetime, timezone, timedelta

PROJECT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(PROJECT, "data")
KST = timezone(timedelta(hours=9))
SRC = os.path.join(DATA, "market-indicators.json")
HIST = os.path.join(DATA, "market-history.json")
STATUS = os.path.join(DATA, "indicator-status.json")

# 발표 주기가 긴 통계(월간·회의 단위) — '오래됨'만으로 미갱신 처리하지 않는다.
PERIODIC = ("CPI", "PPI", "PCE", "기준금리", "GDP", "실업", "고용", "PMI")
STALE_WORDS = ("직전값", "미확인", "확인 불가", "확인불가", "갱신 못", "값 유지")
MAX_DAILY_AGE = 4       # 일간 지표가 이 일수보다 오래되면 미갱신(주말·연휴 감안)


def parse_day(text, ref):
    """'+2.26%(12/17 마감)' → '2026-12-17'. 연도는 기준일에서 추정(연말·연초 보정)."""
    m = re.search(r"(?<!\d)(\d{1,2})/(\d{1,2})(?!\d)", str(text or ""))
    if not m:
        return None
    month, day = int(m.group(1)), int(m.group(2))
    if not (1 <= month <= 12 and 1 <= day <= 31):
        return None
    year = ref.year - 1 if month - ref.month > 6 else ref.year
    try:
        return datetime(year, month, day).strftime("%Y-%m-%d")
    except ValueError:
        return None


def status_of(item, ref):
    """지표 한 줄 → 관측일·발표일·출처·미갱신 여부. 에이전트가 구조화 필드를 줬으면 그것을 우선한다."""
    name = item.get("name") or ""
    text = f"{item.get('value', '')} {item.get('change', '')}"
    periodic = any(k in name for k in PERIODIC)
    observed = item.get("observedAt") or parse_day(item.get("change"), ref)
    released = item.get("releasedAt")
    reason = None
    if item.get("stale") is True:
        reason = item.get("staleReason") or "이번 회차에 새 값을 확인하지 못함"
    elif any(w in text for w in STALE_WORDS) or num(item.get("value")) is None:
        reason = "이번 회차에 새 값을 확인하지 못함(직전값)"
    elif not periodic and observed:
        age = (ref.date() - datetime.strptime(observed, "%Y-%m-%d").date()).days
        if age > MAX_DAILY_AGE:
            reason = f"관측일이 {age}일 전"
    return {"name": name, "value": item.get("value"), "change": item.get("change"),
            "source": item.get("source"), "kind": "periodic" if periodic else "daily",
            "period": item.get("period") or (
                (re.search(r"\d{1,2}월", str(item.get("change") or "")) or [None])[0] if periodic else None), "observedAt": observed, "releasedAt": released,
            "stale": reason is not None, "staleReason": reason}

def num(s):
    """'8,726.60' -> 8726.6, '약 4.5%' -> 4.5, '$80.x' -> 80.0 (첫 실수 추출)"""
    if s is None:
        return None
    m = re.search(r"-?\d[\d,]*\.?\d*", str(s).replace(",", ""))
    return float(m.group()) if m else None

def main():
    if not os.path.exists(SRC):
        print("[track] market-indicators.json 없음 — skip")
        return
    cur = json.load(open(SRC, encoding="utf-8"))
    date = os.environ.get("BRIEFING_DATE") or datetime.now(KST).strftime("%Y-%m-%d")

    hist = {"updatedAt": None, "series": {}}
    if os.path.exists(HIST):
        try:
            hist = json.load(open(HIST, encoding="utf-8"))
        except Exception:
            pass
    series = hist.setdefault("series", {})

    def put(name, value, day=None):
        if value is None:
            return
        series.setdefault(name, {})[day or date] = value  # 같은 날 재실행 시 최신값으로 덮어씀

    ref = datetime.strptime(date, "%Y-%m-%d")
    statuses, skipped = [], 0
    # 주식 공포·탐욕
    sf = cur.get("stock_fng") or {}
    sf_status = status_of({"name": "주식 공포·탐욕", **sf,
                           "change": sf.get("change") or sf.get("asOf") or ""}, ref)
    if any(w in str(cur.get("note", "")) for w in ("공포탐욕", "공포·탐욕")) and \
            "직전값" in str(cur.get("note", "")) and not sf.get("observedAt"):
        sf_status.update(stale=True, staleReason="이번 회차에 새 값을 확인하지 못함(직전값)")
    statuses.append(sf_status)
    if sf_status["stale"]:
        skipped += 1
    else:
        put("주식 공포·탐욕", num(sf.get("value")), sf_status["observedAt"])
    # 증시·매크로 지표 — 미갱신(직전값)은 오늘 값처럼 시계열에 쌓지 않는다.
    for idx in cur.get("indices", []):
        nm = idx.get("name")
        if not nm:
            continue
        st = status_of(idx, ref)
        statuses.append(st)
        if st["stale"]:
            skipped += 1
            continue
        put(nm, num(idx.get("value")), st["observedAt"] if st["kind"] == "daily" else None)

    with open(STATUS, "w", encoding="utf-8") as f:
        json.dump({"updatedAt": datetime.now(KST).isoformat(timespec="seconds"),
                   "briefingDate": date, "session": cur.get("session"),
                   "note": "관측일=값이 실제로 찍힌 날, 발표일=통계가 공표된 날. 미갱신 지표는 추세·신호 계산에서 제외.",
                   "staleCount": skipped, "indicators": statuses},
                  f, ensure_ascii=False, indent=1)

    hist["updatedAt"] = datetime.now(KST).isoformat(timespec="seconds")
    with open(HIST, "w", encoding="utf-8") as f:
        json.dump(hist, f, ensure_ascii=False, indent=1)

    days = max((len(v) for v in series.values()), default=0)
    print(f"[track] {date} 지표 {len(series)}종 누적 (최장 {days}일 시계열) · 미갱신 {skipped}종 제외")

if __name__ == "__main__":
    main()
