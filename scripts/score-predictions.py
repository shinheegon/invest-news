#!/usr/bin/env python3
# 예측 자동 채점기 — verification.json 의 '아직 채점되지 않은' 케이스를 v2 규칙으로 채점한다.
# 규칙은 scoring_rules.py(포착 이후 첫 거래 종가 기준 · 종목/지수 날짜 일치 · D+3/D+7 분리).
# 이미 남아 있는 예전 채점 기록은 건드리지 않는다(감사·비교는 audit-verification.py).
# 2026-09 네이버 일별시세 페이지 폐지로 naver_prices.py(JSON API)로 이전. 표준 라이브러리만.
import json, os, sys
from datetime import date, datetime, timezone, timedelta

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import naver_prices as nv
from scoring_rules import capture_session, score_case

PROJECT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(PROJECT, "data")
KST = timezone(timedelta(hours=9))
VF = os.path.join(DATA, "verification.json")
LOOKBACK_DAYS = 45      # 이보다 오래된 미채점 건은 감사 스크립트가 일괄 처리


def main():
    if not os.path.exists(VF):
        print("[score] verification.json 없음 — skip"); return
    vf = json.load(open(VF, encoding="utf-8"))
    today = os.environ.get("BRIEFING_DATE") or datetime.now(KST).strftime("%Y-%m-%d")
    start = (date.fromisoformat(today) - timedelta(days=LOOKBACK_DAYS + 20)).isoformat()
    cutoff = (date.fromisoformat(today) - timedelta(days=LOOKBACK_DAYS)).isoformat()
    try:
        krx = json.load(open(os.path.join(DATA, "krx-names.json"), encoding="utf-8")).get("stocks", {})
    except Exception:
        krx = {}
    indices = {c: nv.daily_series("index", c, start, today) for c in ("KOSPI", "KOSDAQ")}
    if not all(indices.values()):
        print("[score] 지수 데이터를 받지 못함 — 이번 회차 채점 생략"); return

    scored = 0
    for c in vf.get("cases", []):
        fd = c.get("flagDate") or ""
        code = nv.ticker_of(c.get("name"))
        if not code or fd < cutoff or (c.get("market") and c["market"] != "韓"):
            continue
        checks = c.setdefault("checks", [])
        have = {ch.get("horizon") for ch in checks}
        if {"D+3", "D+7"} <= have:
            continue
        stock = nv.daily_series("item", code, start, today)
        if not stock:
            continue
        market = (krx.get(code) or {}).get("market") or nv.market_of(code)
        idx_code = "KOSDAQ" if "KOSDAQ" in str(market).upper() else "KOSPI"
        res = score_case(fd, capture_session(c, os.path.join(PROJECT, "briefings")),
                         stock, indices[idx_code], c.get("type") == "warning", today)
        if res["basePrice"] and c.get("flagPrice") in (None, 0):
            c["flagPrice"] = res["basePrice"]
            c["flagPriceDate"] = res["baseDate"]
        for hz, rec in res["checks"].items():
            if rec and hz not in have:
                checks.append({"horizon": hz, **rec, "index": idx_code,
                               "baseDate": res["baseDate"], "rule": "v2"})
                scored += 1
        if res["issues"]:
            c["scoreIssues"] = res["issues"]
        # 오늘(최근 거래일) 종가 → priceLog(주가 곡선)
        last = max(stock)
        pl = c.setdefault("priceLog", [])
        if not any(p.get("date") == last for p in pl):
            pl.append({"date": last, "price": stock[last]["close"]})
        if not res["pending"] and res["baseDate"]:
            c["status"] = "verified"

    vf["updatedAt"] = datetime.now(KST).isoformat(timespec="seconds")
    json.dump(vf, open(VF, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    print(f"[score] 신규 채점 {scored}건 / 총 {len(vf.get('cases', []))}건 (v2 규칙·초과수익 기준)")


if __name__ == "__main__":
    main()
