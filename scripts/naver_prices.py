#!/usr/bin/env python3
"""네이버 증권 일별 종가·수급 조회 공용 모듈(표준 라이브러리만).

2026-09 중순 finance.naver.com 의 sise_day / sise_index_day 페이지가 폐지(410)되어
api.stock.naver.com · m.stock.naver.com JSON API 로 옮겼다. 모든 값에는 '관측일'이 붙는다.
"""

from __future__ import annotations

import json
import re
from urllib.request import Request, urlopen

UA = {"User-Agent": "Mozilla/5.0 (news-briefing)"}
CHART = "https://api.stock.naver.com/chart/domestic/{kind}/{code}/day?startDateTime={s}&endDateTime={e}"
SOURCE_STOCK = "https://m.stock.naver.com/domestic/stock/{code}/total"
SOURCE_INDEX = "https://m.stock.naver.com/domestic/index/{code}/total"

_cache: dict[tuple, dict] = {}


def fetch_json(url: str, timeout: int = 12):
    with urlopen(Request(url, headers=UA), timeout=timeout) as response:
        return json.loads(response.read().decode("utf-8", "ignore"))


def ticker_of(name: str | None) -> str | None:
    match = re.search(r"\((\d{6})\)", name or "")
    return match.group(1) if match else None


def _iso(yyyymmdd: str) -> str:
    return f"{yyyymmdd[:4]}-{yyyymmdd[4:6]}-{yyyymmdd[6:8]}"


def daily_series(kind: str, code: str, start: str, end: str) -> dict[str, dict]:
    """{날짜: {"close": 종가, "volume": 거래량}}. kind = 'item'(종목) | 'index'(지수).

    start·end 는 'YYYY-MM-DD'. 실패하면 빈 dict(호출 측이 '채점 불가'로 처리).
    """
    key = (kind, code, start, end)
    if key in _cache:
        return _cache[key]
    out: dict[str, dict] = {}
    try:
        rows = fetch_json(CHART.format(
            kind=kind, code=code, s=start.replace("-", ""), e=end.replace("-", "")))
        for row in rows or []:
            close = row.get("closePrice")
            if close in (None, 0):
                continue
            out[_iso(str(row["localDate"]))] = {
                "close": float(close),
                "volume": row.get("accumulatedTradingVolume") or 0,
            }
    except Exception:
        out = {}
    _cache[key] = out
    return out


def market_of(code: str) -> str:
    """종목의 시장 → 비교 지수 코드('KOSPI' | 'KOSDAQ')."""
    key = ("market", code)
    if key in _cache:
        return _cache[key]["index"]
    index = "KOSPI"
    try:
        info = fetch_json(f"https://m.stock.naver.com/api/stock/{code}/basic")
        exchange = info.get("stockExchangeType") or {}
        text = f"{exchange.get('code', '')} {exchange.get('nameEng', '')} {exchange.get('name', '')}".upper()
        if "KQ" in text.split() or "KOSDAQ" in text:
            index = "KOSDAQ"
    except Exception:
        pass
    _cache[key] = {"index": index}
    return index


def _eok(text) -> int | None:
    try:
        return int(str(text).replace(",", "").replace("+", ""))
    except (TypeError, ValueError):
        return None


def index_flow(index: str, bizdate: str | None = None) -> dict | None:
    """지수의 투자자별 순매수(억원). bizdate='YYYY-MM-DD' 생략 시 최근 거래일."""
    url = f"https://m.stock.naver.com/api/index/{index}/trend"
    if bizdate:
        url += f"?bizdate={bizdate.replace('-', '')}"
    try:
        row = fetch_json(url)
    except Exception:
        return None
    if not row or not row.get("bizdate"):
        return None
    return {
        "date": _iso(row["bizdate"]),
        "individual": _eok(row.get("personalValue")),
        "foreign": _eok(row.get("foreignValue")),
        "institution": _eok(row.get("institutionalValue")),
    }


def stock_flow(code: str, days: int = 5) -> list[dict]:
    """종목의 일별 외국인·기관·개인 순매수 수량(주). 최근일이 앞."""
    try:
        rows = fetch_json(f"https://m.stock.naver.com/api/stock/{code}/trend?pageSize={days}")
    except Exception:
        return []
    out = []
    for row in rows or []:
        if not row.get("bizdate"):
            continue
        out.append({
            "date": _iso(row["bizdate"]),
            "foreign": _eok(row.get("foreignerPureBuyQuant")),
            "institution": _eok(row.get("organPureBuyQuant")),
            "individual": _eok(row.get("individualPureBuyQuant")),
            "close": _eok(row.get("closePrice")),
        })
    return out
