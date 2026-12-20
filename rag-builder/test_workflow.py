import io
import tempfile
import unittest
from unittest.mock import patch

from catalog import Catalog
from parsers import text_records


class FamilyWorkflow(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.db = Catalog(folder.name, start=False)
        self.library = self.db.create("物理")["id"]

    def add(self, text):
        data = text.encode()
        doc = self.db.upload(self.library, "单元练习.txt", io.BytesIO(data), len(data), True)["document"]
        self.assertTrue(self.db.run_one())
        saved = self.db.document(doc["id"])
        self.assertIn(saved["status"], ("ready", "review"), saved["error"])
        return doc["id"]

    def test_numbered_answers_and_review(self):
        self.add("1. 求加速度\n2. 求摩擦力\n答案：已有\n参考答案\n1. 甲乙\n2. 不可覆盖")
        rows = {r["title"]: r for r in self.db.items(self.library)["items"]}
        self.assertEqual(rows["第 1 题"]["answer"], "甲乙")
        self.assertEqual(rows["第 2 题"]["answer"], "已有")
        self.assertTrue(rows["第 1 题"]["reason"])
        self.assertIn("第 1 题", [r["title"] for r in self.db.search(self.library, "甲乙")])
        row = rows["第 1 题"]
        self.db.edit_item(row["id"], dict(row, confirmed=True))
        with self.assertRaises(ValueError):
            self.db.edit_item(row["id"], row)

    def test_complete_answer_section(self):
        self.add("1. 判断摩擦力方向\n2. 求摩擦力大小\n参考答案\n1. 水平向右\n2. 三牛")
        self.assertEqual(self.db.items(self.library)["total"], 2)
        self.assertEqual(self.db.items(self.library, issue="missing")["total"], 0)
        self.assertEqual(self.db.detail(self.library)["stats"]["missing_answers"], 0)
        self.assertEqual(len(self.db.search(self.library, "三牛")), 1)

    def test_separate_page_and_repeated_numbers(self):
        pages = ["1. 力\n2. 速度", "1. 电阻", "参考答案\n1. 甲\n2. 乙"]
        with patch("catalog.pages", return_value=[
            (n, text_records(text, n, "auto")) for n, text in enumerate(pages, 1)
        ]):
            self.add("分三页")
        rows = self.db.items(self.library)["items"]
        self.assertEqual([r["answer"] for r in rows if r["title"] == "第 1 题"], ["", ""])
        self.assertEqual(next(r["answer"] for r in rows if r["title"] == "第 2 题"), "乙")

    def test_search_scope_and_duplicates(self):
        self.add("1. 判断摩擦力方向\n2. 求摩擦力大小\n答案：三牛")
        other = self.add("1. 判断摩擦力方向\n2. 摩擦力与支持力关系")
        self.assertEqual(self.db.items(self.library, issue="duplicates")["total"], 2)
        self.assertEqual(self.db.items(self.library, issue="missing")["total"], 3)
        seed = self.db.search(self.library, "判断摩擦力方向")[0]
        data = self.db.lookup(self.library, "", similar=seed["id"], answered=True)
        self.assertEqual([r["answer"] for r in data["items"]], ["三牛"])
        data = self.db.lookup(self.library, "", similar=seed["id"], document=other)
        self.assertEqual([r["body"] for r in data["items"]], ["摩擦力与支持力关系"])
        with self.assertRaises(ValueError):
            self.db.lookup(self.db.create("其他")["id"], "", similar=seed["id"])

    def test_semantic_status(self):
        self.add("动量守恒")
        with self.db.connect() as conn:
            from catalog import MODEL
            conn.execute("INSERT INTO vectors SELECT id,?,? FROM items", (MODEL,b"vector"))
        with patch.object(self.db.embedding, "encode", side_effect=ValueError):
            result = self.db.lookup(self.library, "动量")
            self.assertEqual(result["mode"], "fallback")
            self.assertEqual(len(result["items"]), 1)
        with patch.object(self.db.embedding, "encode", return_value=b"vector"), \
             patch.object(self.db.embedding, "similarities", side_effect=lambda q, rows: [(r[0], .9) for r in rows]):
            self.assertEqual(self.db.lookup(self.library, "动量")["mode"], "hybrid")

    def test_split_merge_and_recover(self):
        from backup import snapshot, history, history_path, restore_library
        self.add("1. 电阻甲电阻乙\n答案：甲乙")
        row = self.db.items(self.library)["items"][0]
        snapshot(self.db, self.library, "整理前")
        self.db.organize(self.library, {"action":"split","items":[row],"parts":["电阻甲","电阻乙"]})
        parts = sorted(self.db.items(self.library)["items"],key=lambda r:r["body"],reverse=True)
        self.assertEqual(len(parts), 2)
        with self.assertRaises(ValueError):
            self.db.organize(self.library, {"action":"merge","items":[parts[0],row]})
        self.assertEqual(self.db.items(self.library)["total"],2)
        self.db.organize(self.library, {"action":"merge","items":parts})
        merged = self.db.items(self.library)["items"]
        self.assertEqual(len(merged),1)
        self.assertEqual(merged[0]["answer"],"甲乙")
        self.db.organize(self.library, {"action":"tag","items":merged,"tag":"强化训练"})
        self.assertTrue(self.db.search(self.library,"强化训练"))
        snapshot(self.db, self.library, "整理前")
        backups = history(self.db)
        self.assertEqual(len(backups),1)
        copy = restore_library(self.db,history_path(self.db,backups[0]["id"]))
        self.assertEqual(self.db.items(copy["id"])["items"][0]["body"],row["body"])

    def test_ordered_scans(self):
        import json
        from PIL import Image
        from scans import upload_scan, preview
        photo=io.BytesIO()
        Image.new("RGB",(210,320),"white").save(photo,"PNG")
        raw=photo.getvalue()
        pages=[{"size":len(raw),"turn":i,"answer":bool(i)} for i in range(2)]
        data=json.dumps(pages).encode()+b"\n"+raw+raw
        doc=upload_scan(self.db,self.library,"模拟试卷",io.BytesIO(data),len(data),True)["document"]
        duplicate=upload_scan(self.db,self.library,"模拟试卷",io.BytesIO(data),len(data),True)
        self.assertTrue(duplicate["duplicate"])
        with patch.object(self.db,"read_image",side_effect=[("1. 题目甲",""),("1. 参考结果","")]):
            self.db.run_one()
        rows=self.db.items(self.library)["items"]
        self.assertEqual(len(rows),1)
        self.assertEqual(rows[0]["answer"],"参考结果")
        with Image.open(io.BytesIO(preview(self.db.file(doc["id"])[0],2))) as second:
            self.assertGreater(second.width,second.height)

    def test_word_fraction(self):
        from docx import Document
        from docx.oxml import parse_xml
        from docx.oxml.ns import nsdecls
        from parsers import pages
        doc=Document()
        para=doc.add_paragraph("计算")
        para._p.append(parse_xml(f'<m:oMath {nsdecls("m")}><m:f><m:num><m:r><m:t>1</m:t></m:r></m:num>'
                                  '<m:den><m:r><m:t>2</m:t></m:r></m:den></m:f></m:oMath>'))
        path=self.db.root/"word.docx"
        doc.save(path)
        self.assertIn(r"\frac{1}{2}",next(pages(path,"auto"))[1][0]["body"])

    def test_exact_question_outside_shortlist(self):
        import json
        data = [{"body":f"电磁感应练习第 {i} 题"} for i in range(200)]
        data[-1]["body"] = "电磁感应练习第 9 题。"
        raw = json.dumps(data).encode()
        self.db.upload(self.library,"set.json",io.BytesIO(raw),len(raw),True)
        self.db.run_one()
        rows = self.db.search(self.library,data[-1]["body"])
        self.assertEqual(rows[0]["body"],data[-1]["body"])
        self.assertEqual(self.db.lookup(self.library,data[-1]["body"],answered=True)["items"],[])

    def test_hide_incomplete_pages_from_web_selection(self):
        doc = self.add("1. 判断摩擦力方向")
        with self.db.connect() as conn:
            conn.execute("UPDATE documents SET status='running' WHERE id=?", (doc,))
        self.assertFalse(self.db.items(self.library, complete=True)["items"])
        self.assertFalse(self.db.lookup(self.library,"摩擦力",complete=True)["items"])
        self.assertTrue(self.db.search(self.library,"摩擦力"))
        with self.db.connect() as conn:
            conn.execute("UPDATE documents SET status='review' WHERE id=?", (doc,))
        self.assertTrue(self.db.items(self.library, complete=True)["items"])
        self.assertTrue(self.db.lookup(self.library,"摩擦力",complete=True)["items"])

    def test_short_answer_omission_is_flagged(self):
        self.add("1. 物体质量\n2. 物体重力\n参考答案\n2. 十牛")
        missing = self.db.items(self.library, issue="missing")["items"]
        self.assertEqual(len(missing), 1)
        self.assertIn("未匹配到答案", missing[0]["reason"])
        self.assertEqual(missing[0]["answer"], "")

    def test_formula_layout_keeps_decimals(self):
        from ocr_engine import separate_questions
        text = separate_questions("1.解方程$x^{2}+2x+1=0$ 2.判断滑动摩擦力方向 3.14 米")
        rows = text_records(text, 1, "auto")
        self.assertEqual(len(rows), 2)
        self.assertIn("3.14 米", rows[1]["body"])
