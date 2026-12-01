"""资金月报人工记录按主体和报告月隔离。只使用新建临时库。"""
from contextlib import closing
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

V11 = Path(__file__).resolve().parents[1] / "数仓" / "v11"


class MonthlyReportTests(unittest.TestCase):
    def setUp(self):
        sys.path.insert(0, str(V11))
        self.addCleanup(sys.path.remove, str(V11))
        import db11

        self.db = db11
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.enterContext(patch.object(db11, "DB_PATH", str(Path(temp.name) / "temp.db")))
        with closing(db11.conn()) as c, c:
            c.executescript((V11 / "schema.sql").read_text(encoding="utf-8"))
            c.execute("INSERT INTO dim_entity(short,name) VALUES('测试主体','测试主体公司')")
        self.fields = {"review": "首行\n次行", "actions": "核对回款", "risks": "待确认"}

    def test_monthly_note_can_be_reopened_and_is_isolated_by_scope(self):
        saved = self.db.save_monthly_report_note("ALL", "2026-10", 0, self.fields)["note"]
        self.assertEqual(saved["revision"], 1)
        self.assertEqual(self.db.monthly_report_note("ALL", "2026-10")["note"], saved)
        self.assertEqual(self.db.monthly_report_note("测试主体", "2026-10")["note"]["review"], "")
        self.assertEqual(self.db.monthly_report_note("ALL", "2026-11")["note"]["review"], "")

    def test_note_retries_and_concurrent_edits_do_not_overwrite(self):
        first = self.db.save_monthly_report_note("测试主体", "2026-10", 0, self.fields)
        self.assertEqual(self.db.save_monthly_report_note("测试主体", "2026-10", 0, self.fields), first)
        newer = {**self.fields, "risks": "更新后的风险"}
        conflict = self.db.save_monthly_report_note("测试主体", "2026-10", 0, newer)
        self.assertTrue(conflict["conflict"])
        self.assertEqual(conflict["note"], first["note"])
        saved = self.db.save_monthly_report_note("测试主体", "2026-10", 1, newer)["note"]
        self.assertEqual((saved["revision"], saved["risks"]), (2, "更新后的风险"))
        self.assertIn("error", self.db.monthly_report_note("ALL", "2026-13"))
        self.assertIn("error", self.db.save_monthly_report_note("无效范围", "2026-10", 0, newer))
