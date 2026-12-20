import io
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from PIL import Image, ImageDraw
from docx import Document

import backup
import figures
import figure_ai
from catalog import Catalog


def sample(circle=False):
    photo = Image.new("RGB",(400,300),"white")
    draw = ImageDraw.Draw(photo)
    if circle:
        draw.ellipse((40,20,360,280),outline="black",width=5)
    else:
        draw.line([(50,250),(50,40),(360,250),(50,250)],fill="black",width=6)
    data = io.BytesIO()
    photo.save(data,"PNG")
    return data.getvalue()


class FigureTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.db = Catalog(folder.name,start=False)
        self.lib = self.db.create("图形练习")["id"]

    def upload(self,name,data,text="1. 如图，求 x 的值"):
        doc = self.db.upload(self.lib,name,io.BytesIO(data),len(data),True)["document"]
        with patch.object(self.db,"read_image",return_value=(text,"")):
            self.db.run_one()
        result = self.db.document(doc["id"])
        self.assertIn(result["status"],("ready","review"),result["error"])
        return self.db.items(self.lib,document=doc["id"])["items"]

    def test_same_text_different_images(self):
        triangle = self.upload("triangle.png",sample())[0]
        circle = self.upload("circle.png",sample(True))[0]
        self.assertEqual(self.db.detail(self.lib)["stats"]["figure_review"],2)
        self.assertEqual(len(self.db.search(self.lib,triangle["body"])),2)
        for row in [triangle,circle]:
            self.db.edit_item(row["id"],dict(row,confirmed=True,figuresConfirmed=True))
        self.assertEqual(self.db.items(self.lib,issue="duplicates")["total"],0)
        self.assertEqual(self.db.lookup(self.lib,"",similar=circle["id"])["items"][0]["id"],triangle["id"])
        vector = figures.feature(figures.decode(sample()))
        hits = self.db.lookup(self.lib, "",picture=vector)["items"]
        self.assertEqual(hits[0]["id"],triangle["id"])
        self.assertIn("图形相似",hits[0]["matched"])
        self.assertFalse(self.db.lookup(self.db.create("独立")["id"],"",picture=vector)["items"])
        self.assertFalse(self.db.lookup(self.lib,"",picture=vector,answered=True)["items"])

    def test_crop_backup_and_organize(self):
        row, other = self.upload("page.png",sample(),"1. 如图，求 x\n2. 如图，求 x")
        self.assertFalse(row["figures"])
        fields = dict(row,figures=[{"bounds":[200,200,9500,9900]}],caption="勾股定理",figuresConfirmed=True)
        self.db.edit_item(row["id"],fields)
        with self.assertRaises(ValueError):
            self.db.edit_item(row["id"],fields)
        row = self.db.search(self.lib,"勾股定理")[0]
        self.assertEqual(row["figures"][0]["bounds"],fields["figures"][0]["bounds"])
        file = backup.export_library(self.db,self.lib)
        self.addCleanup(file.unlink,missing_ok=True)
        restored = backup.restore_library(self.db,file)["id"]
        copy = self.db.search(restored,"勾股定理")[0]
        self.assertEqual(row["figures"],copy["figures"])
        self.assertEqual(copy["visual"],row["visual"])
        self.db.organize(self.lib,{"action":"split","items":[row],"parts":[row["body"][:2],row["body"][2:]]})
        split = [r for r in self.db.items(self.lib)["items"] if r["figures"]]
        self.assertEqual(len(split),2)
        self.assertTrue(all(r["visual"].startswith("?") for r in split))
        self.db.organize(self.lib,{"action":"merge","items":split})
        merged = [r for r in self.db.items(self.lib)["items"] if r["figures"]]
        self.assertEqual(len(merged[0]["figures"]),1)
        self.db.delete_library(self.lib)
        with self.db.connect() as conn:
            self.assertEqual(conn.execute("SELECT count(*) FROM figures").fetchone()[0],1)

    def test_docx_and_pdf(self):
        doc = Document()
        for n in [1,2]:
            doc.add_paragraph(str(n)+". 如图求角度")
            doc.add_picture(io.BytesIO(sample(n==2)))
        data = io.BytesIO()
        doc.save(data)
        rows = self.upload("试卷.docx",data.getvalue())
        self.assertEqual(len(rows),2)
        self.assertNotEqual(rows[0]["figures"][0]["sha"],rows[1]["figures"][0]["sha"])
        pdf = io.BytesIO()
        figures.decode(sample()).save(pdf,"PDF")
        row = self.upload("扫描.pdf",pdf.getvalue())[0]
        self.assertEqual(len(row["figures"]),1)

    def test_budget_cache(self):
        row = self.upload("line.png",sample())[0]
        args = self.db,row["id"],0,row["updated"]
        with patch.object(figure_ai,"local_key",return_value="stub"), patch.object(figure_ai,"describe",return_value="直角三角形") as call:
            with self.assertRaises(ValueError):
                figure_ai.analyze(*args)
            with self.db.connect() as conn:
                conn.execute("UPDATE vision_usage SET daily=1")
            self.assertFalse(figure_ai.analyze(*args)["cached"])
            self.assertTrue(figure_ai.analyze(*args)["cached"])
            self.assertEqual(call.call_count,1)
            with self.db.connect() as conn:
                self.assertEqual(figure_ai.status(conn)["used"],1)

    def test_photo_only_and_duplicate_confirmation(self):
        row = self.upload("photo.png",sample(),"")[0]
        self.db.edit_item(row["id"],dict(row,caption="三角形",figuresConfirmed=True))
        self.assertEqual(self.db.search(self.lib,"三角形")[0]["id"],row["id"])
        with self.assertRaises(ValueError):
            self.db.edit_item(row["id"],dict(self.db.items(self.lib)["items"][0],figures=[]))
        rows = self.upload("两题.txt","1. 见图求角度\n2. 见图求角度".encode())
        for item in rows:
            import base64
            ref = {"data":base64.b64encode(sample()).decode()}
            self.db.edit_item(item["id"],dict(item,figures=[ref],figuresConfirmed=True))
        self.assertEqual(self.db.items(self.lib,issue="duplicates")["total"],2)
        self.assertEqual(self.db.detail(self.lib)["stats"]["duplicates"],1)
        self.assertEqual(len(self.db.search(self.lib,"见图求角度")),1)

    def test_old_library(self):
        # Simulate an older database before illustration support.
        self.upload("旧题.txt","1. 如图求长度\n2. 如图求长度".encode())
        with self.db.connect() as conn:
            conn.execute("DROP TABLE figures")
            conn.execute("ALTER TABLE items DROP COLUMN visual")
            conn.execute("ALTER TABLE items DROP COLUMN caption")
        for _ in range(2):
            db = Catalog(self.db.root,start=False)
            self.assertEqual(db.items(self.lib,issue="figure_review")["total"],2)
            self.assertEqual(len(db.search(self.lib,"如图求长度")),2)
            self.assertEqual(db.detail(self.lib)["stats"]["duplicates"],0)
