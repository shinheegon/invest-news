#!/usr/bin/env python3
"""검증 기록 감사 + v2 재채점 → data/verification-audit.json

verification.json(원본 기록)은 **절대 고치지 않는다**. 이 스크립트는
  ① 예전 채점 기록의 결함(포착 이전 가격·날짜 불일치 등)을 표시하고
  ② 같은 예측을 v2 규칙(scoring_rules.py)으로 다시 채점해
  ③ 수정 전/후 통계를 나란히 남긴다.
사이트의 '유효 적중률'은 이 파일의 v2 결과만 쓴다. 표준 라이브러리만.
"""

from __future__ import annotations

import json
import os
import sys
from datetime import date, datetime, timedelta, timezone

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import naver_prices as nv  # noqa: E402
from scoring_rules import HORIZONS, audit_legacy, score_case, tally
from scoring_rules import capture_session as _capture_session  # noqa: E402

PROJECT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(PROJECT, "data")
KST = timezone(timedelta(hours=9))
SRC = os.path.join(DATA, "verification.json")
OUT = os.path.join(DATA, "verification-audit.json")
KRX = os.path.join(DATA, "krx-names.json")

ISSUE_LABEL = {
    "pre_capture_prev_day": "포착 전날 가격으로 채점",
    "pre_capture_after_close": "살 수 없던 직전 종가로 채점(장 마감 뒤·휴장일 포착)",
    "base_unmatched": "기준가 출처 불명(어느 종가와도 불일치)",
    "date_mismatch": "종목·지수 날짜 불일치(거래 없는 날의 옛 가격 사용)",
    "no_ticker": "종목코드 없음 — 채점 불가",
    "not_domestic": "국내 상장 아님 — 채점 대상 아님",
    "no_price_data": "가격 데이터 없음(상장폐지·코드 오류 가능)",
    "no_index_data": "지수 데이터 없음",
    "no_trade_on_base": "기준일에 거래 없음(거래정지 등)",
    "no_trade_on_D+3": "D+3 평가일에 거래 없음",
    "no_trade_on_D+7": "D+7 평가일에 거래 없음",
}
LEGACY_INVALIDATING = {"pre_capture_prev_day", "pre_capture_after_close",
                       "base_unmatched", "date_mismatch"}


def case_id(case: dict) -> str:
    return f"{case.get('flagDate')}|{case.get('type')}|{case.get('name')}"


def capture_session(case: dict) -> str | None:
    return _capture_session(case, os.path.join(PROJECT, "briefings"))


def legacy_stats(cases: list[dict]) -> dict:
    """예전 집계 방식 그대로(D+3 없으면 마지막 체크 대용) — '수정 전' 수치."""
    rows = []
    for case in cases:
        checks = case.get("checks") or []
        pick = next((c for c in checks if c.get("horizon") == "D+3"), checks[-1] if checks else None)
        if not pick or not pick.get("verdict"):
            continue
        value = pick.get("excessPct")
        if not isinstance(value, (int, float)):
            value = pick.get("changePct") or 0
        rows.append((pick["verdict"], value))
    return tally(rows)


def v2_stats(entries: list[dict]) -> dict:
    out = {}
    for name, _ in HORIZONS:
        rows = [(e["v2"]["checks"][name]["verdict"], e["v2"]["checks"][name]["excessPct"])
                for e in entries if (e.get("v2") or {}).get("checks", {}).get(name)]
        out[name] = tally(rows)
    return out


def main() -> int:
    if not os.path.exists(SRC):
        print("[audit] verification.json 없음 — skip")
        return 0
    with open(SRC, encoding="utf-8") as file:
        cases = json.load(file).get("cases", [])
    today = os.environ.get("BRIEFING_DATE") or datetime.now(KST).strftime("%Y-%m-%d")
    previous = {}
    if os.path.exists(OUT):
        try:
            with open(OUT, encoding="utf-8") as file:
                previous = {e["id"]: e for e in json.load(file).get("cases", [])}
        except (OSError, ValueError, KeyError):
            previous = {}
    krx = {}
    try:
        with open(KRX, encoding="utf-8") as file:
            krx = json.load(file).get("stocks", {})
    except (OSError, ValueError):
        pass

    flag_dates = [c["flagDate"] for c in cases if c.get("flagDate")]
    if not flag_dates:
        print("[audit] 케이스 없음 — skip")
        return 0
    start = (date.fromisoformat(min(flag_dates)) - timedelta(days=20)).isoformat()
    indices = {code: nv.daily_series("index", code, start, today) for code in ("KOSPI", "KOSDAQ")}
    if not all(indices.values()):
        print("[audit] 지수 데이터를 받지 못함 — 기존 감사 파일 유지")
        return 0

    entries, fetched = [], 0
    for case in cases:
        cid = case_id(case)
        old = previous.get(cid)
        # 두 기간 모두 확정된 건은 다시 조회하지 않는다(결과 불변·속도).
        if old and old.get("final"):
            entries.append(old)
            continue
        session = capture_session(case)
        entry = {
            "id": cid, "name": case.get("name"), "type": case.get("type"),
            "theme": case.get("theme"), "flagDate": case.get("flagDate"), "session": session,
            "legacy": {
                "flagPrice": case.get("flagPrice"),
                "checks": {c.get("horizon"): {k: c.get(k) for k in
                           ("date", "price", "changePct", "indexPct", "excessPct", "verdict")}
                           for c in (case.get("checks") or []) if c.get("horizon")},
                "issues": [],
            },
            "v2": None, "issues": [], "final": False,
        }
        code = nv.ticker_of(case.get("name"))
        if case.get("market") and case["market"] != "韓":
            entry["issues"].append("not_domestic")
            entry["final"] = True
        elif not code:
            entry["issues"].append("no_ticker")
        else:
            stock = nv.daily_series("item", code, start, today)
            fetched += 1
            if not stock:
                entry["issues"].append("no_price_data")
            else:
                market = (krx.get(code) or {}).get("market") or nv.market_of(code)
                index_code = "KOSDAQ" if "KOSDAQ" in str(market).upper() else "KOSPI"
                index = indices[index_code]
                result = score_case(case["flagDate"], session, stock, index,
                                    case.get("type") == "warning", today)
                result["index"] = index_code
                entry["v2"] = result
                entry["issues"] = list(result["issues"])
                entry["legacy"]["issues"] = audit_legacy(case, session, stock, index)
                entry["final"] = not result["pending"]
        entry["legacy"]["valid"] = bool(entry["legacy"]["checks"]) and not (
            set(entry["legacy"]["issues"]) & LEGACY_INVALIDATING)
        entries.append(entry)

    # ── 수정 전/후 비교 ──
    with_legacy = [e for e in entries if e["legacy"]["checks"]]
    legacy_by_id = {case_id(c): c for c in cases}
    before = legacy_stats(cases)
    before_valid_only = legacy_stats(
        [legacy_by_id[e["id"]] for e in with_legacy if e["legacy"]["valid"]])
    issue_counts: dict[str, int] = {}
    for entry in entries:
        for issue in set(entry["legacy"]["issues"]) | set(entry["issues"]):
            issue_counts[issue] = issue_counts.get(issue, 0) + 1
    flips = {"same": 0, "changed": 0, "legacyOnly": 0, "newlyScored": 0}
    flip_list = []
    for entry in entries:
        old = (entry["legacy"]["checks"].get("D+3") or {}).get("verdict")
        new = ((entry.get("v2") or {}).get("checks", {}).get("D+3") or {}).get("verdict")
        if old and new:
            if old == new:
                flips["same"] += 1
            else:
                flips["changed"] += 1
                flip_list.append({"name": entry["name"], "flagDate": entry["flagDate"],
                                  "before": old, "after": new,
                                  "issues": entry["legacy"]["issues"]})
        elif old:
            flips["legacyOnly"] += 1
        elif new:
            flips["newlyScored"] += 1

    by_type = {t: v2_stats([e for e in entries if e["type"] == t])
               for t in ("leading", "discovery", "warning")}
    scored = [e for e in entries if e.get("v2") and any(e["v2"]["checks"].values())]
    out = {
        "updatedAt": datetime.now(KST).isoformat(timespec="seconds"),
        "asOf": today,
        "rule": {
            "base": "포착 이후 첫 거래 종가(오전 포착=포착일 종가, 오후·회차 미상·휴장일 포착=다음 거래일 종가)",
            "alignment": "종목과 비교 지수의 기준일·평가일을 동일하게 맞춤. 그날 거래가 없으면 채점하지 않음",
            "horizons": "D+3·D+7은 기준일 뒤 3·7번째 거래일. 각 기간 데이터가 있을 때만 따로 집계",
            "verdict": "초과수익률(종목−지수) +5%p 이상=적중, 0 미만=빗나감, 그 사이=중립. 후발경고는 반대",
        },
        "issueLabels": ISSUE_LABEL,
        "summary": {
            "total": len(entries),
            "before": before,
            "beforeValidOnly": before_valid_only,
            "legacyScored": len(with_legacy),
            "legacyInvalid": sum(1 for e in with_legacy if not e["legacy"]["valid"]),
            "issueCounts": issue_counts,
            "after": v2_stats(entries),
            "afterByType": by_type,
            "scored": len(scored),
            "pending": sum(1 for e in entries if e.get("v2") and e["v2"]["pending"]
                           and not any(e["v2"]["checks"].values())),
            "unscorable": sum(1 for e in entries if not e.get("v2")
                              or (not e["v2"]["pending"] and not any(e["v2"]["checks"].values()))),
            "d3VerdictFlips": flips,
        },
        "flips": flip_list,
        "cases": entries,
    }
    with open(OUT, "w", encoding="utf-8") as file:
        json.dump(out, file, ensure_ascii=False, indent=1)
    after = out["summary"]["after"]
    print(f"[audit] {len(entries)}건(신규 조회 {fetched}) · 수정 전 적중률 {before['hitRate']}%(n={before['n']})"
          f" → v2 D+3 {after['D+3']['hitRate']}%(n={after['D+3']['n']})"
          f" · D+7 {after['D+7']['hitRate']}%(n={after['D+7']['n']})"
          f" · 예전 기록 무효 {out['summary']['legacyInvalid']}/{len(with_legacy)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
