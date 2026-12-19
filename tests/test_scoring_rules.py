import importlib.util
import sys
import unittest
from datetime import datetime
from pathlib import Path

SCRIPTS = Path(__file__).resolve().parents[1] / "scripts"
sys.path.insert(0, str(SCRIPTS))

from scoring_rules import audit_legacy, base_day_of, score_case, tally  # noqa: E402

spec = importlib.util.spec_from_file_location("track_indicators", SCRIPTS / "track-indicators.py")
track = importlib.util.module_from_spec(spec)
spec.loader.exec_module(track)

# 12/14(월)~12/24 거래일. 12/19·20 은 주말.
DAYS = ["2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18",
        "2026-12-21", "2026-12-22", "2026-12-23", "2026-12-24", "2026-12-28", "2026-12-29", "2026-12-30"]


def series(values, volume=1000):
    return {d: {"close": v, "volume": volume} for d, v in zip(DAYS, values)}


INDEX = series([100] * 12)
STOCK = series([1000, 1100, 1100, 1100, 1210, 1210, 1210, 1210, 1210, 1210, 1210, 1210])


class ScoringRulesTest(unittest.TestCase):
    def test_base_day_never_precedes_capture(self):
        self.assertEqual(base_day_of("2026-12-15", "AM", DAYS), "2026-12-15")
        self.assertEqual(base_day_of("2026-12-15", "PM", DAYS), "2026-12-16")
        self.assertEqual(base_day_of("2026-12-15", None, DAYS), "2026-12-16")
        self.assertEqual(base_day_of("2026-12-19", "AM", DAYS), "2026-12-21")  # 주말 포착

    def test_pm_capture_excludes_same_day_jump(self):
        # 12/15 장중 +10% 뛴 뒤 저녁에 포착 → 그 상승은 성과로 잡지 않는다.
        result = score_case("2026-12-15", "PM", STOCK, INDEX, False, "2026-12-30")
        self.assertEqual(result["baseDate"], "2026-12-16")
        self.assertEqual(result["checks"]["D+3"]["date"], "2026-12-21")
        self.assertEqual(result["checks"]["D+3"]["changePct"], 10.0)

    def test_horizons_are_scored_separately(self):
        result = score_case("2026-12-15", "AM", STOCK, INDEX, False, "2026-12-21")
        self.assertIn("D+3", result["checks"])
        self.assertNotIn("D+7", result["checks"])
        self.assertEqual(result["pending"], ["D+7"])

    def test_no_trade_day_is_not_scored_with_stale_price(self):
        halted = dict(STOCK)
        halted["2026-12-18"] = {"close": 1100, "volume": 0}   # 거래정지: 옛 가격만 남음
        result = score_case("2026-12-15", "AM", halted, INDEX, False, "2026-12-30")
        self.assertIsNone(result["checks"]["D+3"])
        self.assertIn("no_trade_on_D+3", result["issues"])
        self.assertIsNotNone(result["checks"]["D+7"])

    def test_warning_verdict_is_reversed(self):
        falling = series([1000, 1000, 1000, 1000, 900, 900, 900, 900, 900, 900, 900, 900])
        result = score_case("2026-12-15", "AM", falling, INDEX, True, "2026-12-30")
        self.assertEqual(result["checks"]["D+3"]["verdict"], "적중")

    def test_legacy_pre_capture_price_is_flagged(self):
        case = {"flagDate": "2026-12-15", "flagPrice": 1000,
                "checks": [{"horizon": "D+3", "date": "2026-12-18", "verdict": "적중"}]}
        self.assertIn("pre_capture_prev_day", audit_legacy(case, "AM", STOCK, INDEX))
        ok = {**case, "flagPrice": 1100}
        self.assertEqual(audit_legacy(ok, "AM", STOCK, INDEX), [])
        after_close = {**case, "flagDate": "2026-12-14"}   # 12/14 저녁 포착인데 12/14 종가 사용
        self.assertIn("pre_capture_after_close", audit_legacy(after_close, "PM", STOCK, INDEX))

    def test_tally_reports_sample_size(self):
        stats = tally([("적중", 6.0), ("빗나감", -2.0), ("중립", 1.0), ("빗나감", -1.0)])
        self.assertEqual((stats["n"], stats["hit"], stats["miss"], stats["hitRate"]), (4, 1, 2, 25.0))
        self.assertIsNone(tally([])["hitRate"])


class IndicatorStatusTest(unittest.TestCase):
    REF = datetime(2026, 12, 18)

    def test_carried_over_value_is_stale(self):
        status = track.status_of({"name": "VIX", "value": "20.73", "change": "-5.04%(12/10 직전값)"}, self.REF)
        self.assertTrue(status["stale"])
        self.assertEqual(status["observedAt"], "2026-12-10")

    def test_fresh_daily_value(self):
        status = track.status_of({"name": "코스피", "value": "5,153.66", "change": "+2.26%(12/17 마감)"}, self.REF)
        self.assertFalse(status["stale"])
        self.assertEqual(status["observedAt"], "2026-12-17")

    def test_old_daily_value_is_stale_but_monthly_is_not(self):
        old = track.status_of({"name": "금(Gold)", "value": "3,713", "observedAt": "2026-12-10"}, self.REF)
        self.assertTrue(old["stale"])
        cpi = track.status_of({"name": "美 CPI", "value": "3.7%", "change": "11월 전년비", "observedAt": "2026-12-10"}, self.REF)
        self.assertFalse(cpi["stale"])
        self.assertEqual(cpi["period"], "11월")

    def test_explicit_stale_flag_and_year_wrap(self):
        flagged = track.status_of({"name": "원/달러", "value": "1,344", "stale": True}, self.REF)
        self.assertTrue(flagged["stale"])
        self.assertEqual(track.parse_day("(12/30 마감)", datetime(2027, 1, 2)), "2026-12-30")


if __name__ == "__main__":
    unittest.main()
