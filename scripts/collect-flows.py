#!/usr/bin/env python3
"""실제 수급(투자자별 순매수) 수집 → data/market-flows.json

'수급'은 거래소 집계 순매수 금액·수량만을 뜻한다. 뉴스 언급 횟수는 수급이 아니며
이 파일에 넣지 않는다. 모든 값은 관측일(거래일)과 출처를 갖는다. 표준 라이브러리만.
"""

from __future__ import annotations

import json
import os
import sys
from datetime import date, datetime, timedelta, timezone

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import naver_prices as nv  # noqa: E402

PROJECT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(PROJECT, "data")
OUT = os.path.join(DATA, "market-flows.json")
KST = timezone(timedelta(hours=9))
BACKFILL_DAYS = 45
MAX_STOCKS = 30


def streak(rows: list[tuple[str, dict]], who: str) -> dict:
    """최근일부터 같은 방향(순매수/순매도)이 며칠 이어졌는지."""
    days, total, sign = 0, 0, 0
    for _, row in reversed(rows):
        value = row.get(who)
        if value in (None, 0):
            break
        current = 1 if value > 0 else -1
        if sign and current != sign:
            break
        sign = current
        days += 1
        total += value
    return {"direction": "순매수" if sign > 0 else "순매도" if sign < 0 else None,
            "days": days, "sum": total}


def candidate_codes() -> dict[str, str]:
    """조사 후보로 화면에 나오는 종목(코드→이름)만 — 호출 수 제한."""
    found: dict[str, str] = {}
    for filename, keys in (("cross-signal.json", ("topCandidates",)),
                           ("watch-priority.json", ("top",))):
        try:
            with open(os.path.join(DATA, filename), encoding="utf-8") as file:
                payload = json.load(file)
        except (OSError, ValueError):
            continue
        for key in keys:
            for row in payload.get(key, []):
                code = nv.ticker_of(row.get("name"))
                if code and code not in found:
                    found[code] = row["name"].split("(")[0].strip()
    return dict(list(found.items())[:MAX_STOCKS])


def main() -> int:
    today = datetime.now(KST).date()
    payload = {"series": {}}
    if os.path.exists(OUT):
        try:
            with open(OUT, encoding="utf-8") as file:
                payload = json.load(file)
        except (OSError, ValueError):
            payload = {"series": {}}
    series = payload.setdefault("series", {})
    added = 0
    for index in ("KOSPI", "KOSDAQ"):
        rows = series.setdefault(index, {})
        latest = nv.index_flow(index)
        if latest:
            rows[latest.pop("date")] = latest
        # 거래일 달력(지수 일봉)으로 빠진 날만 채운다
        calendar = nv.daily_series(
            "index", index, (today - timedelta(days=BACKFILL_DAYS)).isoformat(), today.isoformat())
        for day in sorted(calendar):
            if day in rows:
                continue
            flow = nv.index_flow(index, day)
            if flow and flow["date"] == day:
                flow.pop("date")
                rows[day] = flow
                added += 1
    stocks = {}
    for code, name in candidate_codes().items():
        days = nv.stock_flow(code, 5)
        if days:
            stocks[code] = {"name": name, "days": days,
                            "foreign5d": sum(d["foreign"] or 0 for d in days),
                            "institution5d": sum(d["institution"] or 0 for d in days)}
    summary = {}
    for index, rows in series.items():
        ordered = sorted(rows.items())
        if not ordered:
            continue
        summary[index] = {
            "observedAt": ordered[-1][0],
            "latest": ordered[-1][1],
            "foreignStreak": streak(ordered, "foreign"),
            "institutionStreak": streak(ordered, "institution"),
            "foreign5d": sum(r.get("foreign") or 0 for _, r in ordered[-5:]),
            "institution5d": sum(r.get("institution") or 0 for _, r in ordered[-5:]),
            "foreign20d": sum(r.get("foreign") or 0 for _, r in ordered[-20:]),
            "days": len(ordered),
        }
    payload.update({
        "updatedAt": datetime.now(KST).isoformat(timespec="seconds"),
        "unit": "억원(지수) · 주(종목)",
        "source": "https://m.stock.naver.com/domestic/index/KOSPI/total",
        "sourceName": "네이버 증권 투자자별 매매동향(한국거래소 집계)",
        "note": "실제 순매수 집계값. 뉴스 언급량과 무관하며, 순매수 자체가 매수 근거는 아니다.",
        "summary": summary,
        "stocks": stocks,
    })
    with open(OUT, "w", encoding="utf-8") as file:
        json.dump(payload, file, ensure_ascii=False, indent=1)
    kospi = summary.get("KOSPI", {})
    print(f"[flows] 지수 {len(series)}종 · 신규 {added}일 · 종목 {len(stocks)}개 · "
          f"코스피 외국인 {kospi.get('foreignStreak')}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
