"""计划申请人回归。只使用由 schema 建立的临时库。"""
from contextlib import closing
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

V11 = Path(__file__).resolve().parents[1] / "数仓" / "v11"


class PlanApplicantTests(unittest.TestCase):
    def setUp(self):
        sys.path.insert(0, str(V11))
        self.addCleanup(sys.path.remove, str(V11))
        import db11

        self.db = db11
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.enterContext(patch.object(db11, "DB_PATH", str(Path(tmp.name) / "test.db")))
        with closing(db11.conn()) as c:
            c.executescript((V11 / "schema.sql").read_text(encoding="utf-8"))
        self.rows = [{"direction": "流入", "amount": 100}]

    def test_reupload_keeps_batch_and_uses_new_applicant(self):
        first = self.db.plan_import("测试公司", "2026-10", "初稿.csv", self.rows, "原申请人")
        second = self.db.plan_import(
            "测试公司", "2026-10", "修订.csv", self.rows, "新申请人", uploaded_by="上传操作人"
        )
        self.assertEqual(first["batch"], second["batch"])
        self.assertTrue(second["reused"])
        saved = self.db.plan_batch_rows(second["batch"])
        self.assertEqual(saved["batch"]["operator"], "新申请人")
        with closing(self.db.conn()) as c:
            log = c.execute("SELECT operator FROM audit_log WHERE action='reupload'").fetchone()
        self.assertEqual(log["operator"], "上传操作人")

    def test_correction_on_active_batch_preserves_rows_and_approval(self):
        bid = self.db.plan_import("测试公司", "2026-10", "计划.csv", self.rows, "原申请人")["batch"]
        self.assertTrue(self.db.plan_update_applicant(bid, "草稿申请人")["ok"])
        self.db.plan_submit(bid, "提交人")
        self.assertTrue(self.db.plan_update_applicant(bid, "审批中申请人")["ok"])
        self.db.plan_approve(bid, "审批人")
        before = self.db.plan_batch_rows(bid)
        self.assertEqual(self.db.plan_update_applicant(bid, "  更正申请人  ", "更正操作人"),
                         {"ok": True, "applicant": "更正申请人"})
        self.db.plan_update_applicant(bid, "更正申请人", "重复点击")
        after = self.db.plan_batch_rows(bid)
        self.assertEqual(after["rows"], before["rows"])
        self.assertEqual(after["batch"], {**before["batch"], "operator": "更正申请人",
                                          "updated_at": after["batch"]["updated_at"]})
        with closing(self.db.conn()) as c:
            logs = c.execute("""SELECT before_val, after_val, operator FROM audit_log
                                WHERE action='update_applicant' ORDER BY id""").fetchall()
        self.assertEqual(len(logs), 3)
        self.assertEqual(tuple(logs[-1]), ("审批中申请人", "更正申请人", "更正操作人"))

    def test_empty_applicant_and_withdrawn_batch_are_rejected(self):
        bid = self.db.plan_import("测试公司", "2026-10", "计划.csv", self.rows, "原申请人")["batch"]
        self.assertIn("error", self.db.plan_update_applicant(bid, "  "))
        self.db.plan_submit(bid)
        self.db.plan_withdraw(bid)
        self.assertIn("error", self.db.plan_update_applicant(bid, "更正申请人"))
        self.assertEqual(self.db.plan_batch_rows(bid)["batch"]["operator"], "原申请人")

    def test_withdrawal_exits_snapshot_and_replacement_requires_new_approval(self):
        old = self.db.plan_import("测试公司", "2026-10", "原计划.csv", self.rows)["batch"]
        self.db.plan_submit(old)
        self.db.plan_approve(old)
        self.assertEqual([r["batch_id"] for r in self.db.snapshot("测试公司", "ALL")["plans"]], [old])
        self.assertTrue(self.db.plan_withdraw(old)["ok"])
        self.assertTrue(self.db.plan_withdraw(old)["already"])
        self.assertIn("error", self.db.plan_approve(old))
        self.assertEqual(self.db.snapshot("测试公司", "ALL")["plans"], [])
        self.assertEqual(self.db.plan_batch_rows(old)["rows"][0]["status"], "withdrawn")

        new = self.db.plan_import("测试公司", "2026-10", "新计划.csv", self.rows)["batch"]
        self.assertNotEqual(new, old)
        self.db.plan_submit(new)
        self.assertEqual(self.db.snapshot("测试公司", "ALL")["plans"], [])
        self.db.plan_approve(new)
        self.assertEqual([r["batch_id"] for r in self.db.snapshot("测试公司", "ALL")["plans"]], [new])

    def test_approved_view_checks_batch_and_line_status(self):
        bid = self.db.plan_import("测试公司", "2026-10", "计划.csv", self.rows, approve=True)["batch"]
        self.assertEqual(len(self.db.snapshot("测试公司", "ALL")["plans"]), 1)
        with closing(self.db.conn()) as c, c:
            c.execute("UPDATE plan_batch SET status='withdrawn' WHERE id=?", (bid,))
        self.assertEqual(self.db.snapshot("测试公司", "ALL")["plans"], [])

    def test_snapshot_orders_same_second_by_bank_balance_chain(self):
        with closing(self.db.conn()) as c, c:
            c.executemany("""INSERT INTO flow_raw(entity,bank,account,txn_date,txn_time,direction,amount,balance,status)
                             VALUES('测试公司','测试银行','A','2026-08-31','17:07:13','支',?,?,'confirmed')""",
                          [(25, 50), (10, 75)])
        snap = self.db.snapshot("测试公司", "2026-08")
        self.assertEqual(snap["balances"][0]["balance"], 50)
        self.assertEqual([r["balance_order"] for r in snap["rows"]], [1, 0])
