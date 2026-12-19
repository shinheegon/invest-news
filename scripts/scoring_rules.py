#!/usr/bin/env python3
"""예측 채점 규칙(v2) — 네트워크 없는 순수 함수. 테스트 대상.

원칙
1. 기준가는 '포착 이후' 처음 거래된 종가만 쓴다(포착 이전 가격 금지).
   - 오전 회차 포착: 포착일(거래일이면) 종가.
   - 오후 회차·회차 미상·휴장일 포착: 그다음 거래일 종가.
2. 종목과 비교 지수는 기준일·평가일을 똑같이 맞춘다. 그날 종목이 거래되지 않았으면
   옛 가격을 끌어다 쓰지 않고 '채점 불가'로 둔다.
3. D+3 과 D+7 은 각자 데이터가 있을 때만 따로 채점한다(서로 대신 쓰지 않는다).
"""

from __future__ import annotations

import os
import re

HIT, NEUTRAL, MISS = "적중", "중립", "빗나감"
HORIZONS = (("D+3", 3), ("D+7", 7))


def verdict_of(excess: float, is_warning: bool) -> str:
    """초과수익률(종목 − 지수) 기준. 후발경고는 부호 반대."""
    if is_warning:
        return HIT if excess <= -5 else MISS if excess >= 5 else NEUTRAL
    return HIT if excess >= 5 else MISS if excess < 0 else NEUTRAL


def traded(series: dict, day: str) -> bool:
    row = series.get(day)
    return bool(row and row.get("close") and (row.get("volume") or 0) > 0)


def base_day_of(flag_date: str, session: str | None, trading_days: list[str]) -> str | None:
    """포착 이후 첫 거래일. session: 'AM' | 'PM' | None(미상 → PM 처럼 보수적으로)."""
    for day in trading_days:
        if day > flag_date or (day == flag_date and session == "AM"):
            return day
    return None


def score_case(flag_date: str, session: str | None, stock: dict, index: dict,
               is_warning: bool, today: str) -> dict:
    """한 예측을 채점한다.

    stock/index: {날짜: {"close": float, "volume": int}} (index 는 volume 무시).
    반환: {"baseDate", "basePrice", "indexBase", "issues": [...],
           "checks": {"D+3": {...}|None, "D+7": {...}|None},
           "pending": ["D+3", ...]}  — pending 은 아직 만기 전.
    """
    out = {"baseDate": None, "basePrice": None, "indexBase": None,
           "issues": [], "checks": {}, "pending": []}
    days = sorted(d for d in index if d <= today)
    if not days or days[0] > flag_date:
        out["issues"].append("no_index_data")
        return out
    base = base_day_of(flag_date, session, days)
    if base is None:
        out["pending"] = [h for h, _ in HORIZONS]
        return out
    out["baseDate"] = base
    out["indexBase"] = index[base]["close"]
    if not traded(stock, base):
        out["issues"].append("no_trade_on_base")
        return out
    out["basePrice"] = stock[base]["close"]

    after = [d for d in days if d > base]
    for name, n in HORIZONS:
        if len(after) < n:
            out["pending"].append(name)
            continue
        target = after[n - 1]
        if not traded(stock, target):
            out["issues"].append(f"no_trade_on_{name}")
            out["checks"][name] = None
            continue
        stock_ret = (stock[target]["close"] - out["basePrice"]) / out["basePrice"] * 100
        index_ret = (index[target]["close"] - out["indexBase"]) / out["indexBase"] * 100
        excess = round(stock_ret - index_ret, 2)
        out["checks"][name] = {
            "date": target, "price": stock[target]["close"],
            "changePct": round(stock_ret, 2), "indexPct": round(index_ret, 2),
            "excessPct": excess, "verdict": verdict_of(excess, is_warning),
        }
    return out


def audit_legacy(case: dict, session: str | None, stock: dict, index: dict) -> list[str]:
    """예전 방식으로 남은 채점 기록의 결함을 찾는다(기록은 지우지 않고 표시만).

    - pre_capture_prev_day    : 기준가가 포착 전날(또는 그 이전) 종가 — 포착 전 움직임까지 성과로 잡힘.
    - pre_capture_after_close : 장 마감 뒤·휴장일 포착인데 직전 종가를 기준가로 씀 — 살 수 없던 가격.
    - base_unmatched          : 기준가가 포착일 앞뒤 어느 종가와도 맞지 않음(출처 불명·근사치).
    - date_mismatch           : 평가일에 종목 거래가 없어 옛 가격과 그날 지수를 비교함.
    """
    issues: list[str] = []
    checks = case.get("checks") or []
    if not checks:
        return issues
    flag_date = case.get("flagDate") or ""
    days = sorted(index)
    base = base_day_of(flag_date, session, days)
    flag_price = case.get("flagPrice")
    if flag_price and stock and base:
        near = sorted(d for d, row in stock.items()
                      if abs(_gap(d, flag_date)) <= 10
                      and abs(row["close"] - flag_price) <= max(1.0, flag_price * 0.001))
        if not near:
            issues.append("base_unmatched")
        elif not any(d >= base for d in near):
            before = [d for d in days if d <= flag_date]
            last_before = before[-1] if before else None
            same_gap = max(near) == last_before and not (session == "AM" and last_before == flag_date)
            # 오전 포착인데 포착일이 거래일이면 기준일=포착일 → 그보다 앞선 종가는 전날 가격
            if session == "AM" and flag_date in index:
                same_gap = False
            issues.append("pre_capture_after_close" if same_gap else "pre_capture_prev_day")
    for check in checks:
        day = check.get("date")
        if not day:
            continue
        if day <= flag_date or (stock and not traded(stock, day)) or (index and day not in index):
            if "date_mismatch" not in issues:
                issues.append("date_mismatch")
    return issues


def _gap(day: str, other: str) -> int:
    from datetime import date
    try:
        a, b = date.fromisoformat(day), date.fromisoformat(other)
    except ValueError:
        return 999
    return (a - b).days


def tally(verdicts_excess: list[tuple[str, float]]) -> dict:
    """[(판정, 초과수익률)] → 집계. 표본 수 n 을 항상 함께 낸다."""
    n = len(verdicts_excess)
    hit = sum(1 for v, _ in verdicts_excess if v == HIT)
    miss = sum(1 for v, _ in verdicts_excess if v == MISS)
    return {
        "n": n, "hit": hit, "neutral": n - hit - miss, "miss": miss,
        "hitRate": round(hit / n * 100, 1) if n else None,
        "avgExcessPct": round(sum(e for _, e in verdicts_excess) / n, 2) if n else None,
    }


def base_name(name: str) -> str:
    return re.sub(r"\s*\(.*?\)\s*", "", name or "").strip()


_briefings: dict[str, str] = {}


def capture_session(case: dict, briefings_dir: str) -> str | None:
    """포착 회차 추정: 포착일 오전 브리핑에 종목명이 있으면 AM, 오후에만 있으면 PM, 없으면 None."""
    name, day = base_name(case.get("name", "")), case.get("flagDate") or ""
    if not name or not day:
        return None
    for session in ("AM", "PM"):
        key = f"{day}-{session}"
        if key not in _briefings:
            try:
                with open(os.path.join(briefings_dir, key + ".md"), encoding="utf-8") as file:
                    _briefings[key] = file.read()
            except OSError:
                _briefings[key] = ""
        if name in _briefings[key]:
            return session
    return None
