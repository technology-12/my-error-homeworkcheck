from __future__ import annotations

import csv
import importlib.util
import io
import json
import os
import re
import subprocess
import sys
import tempfile
import unicodedata
from pathlib import Path
import figures
from scans import pdf_lock, enhance

ROOT = Path(__file__).resolve().parent
SUPPORTED = {".txt", ".md", ".csv", ".json", ".jsonl", ".pdf", ".docx", ".xlsx",
             ".jpg", ".jpeg", ".png", ".webp", ".bmp", ".tif", ".tiff", ".heic", ".heif"}
IMAGES = {".jpg", ".jpeg", ".png", ".webp", ".bmp", ".tif", ".tiff", ".heic", ".heif"}
QUESTION = re.compile(r"(?m)^\s*(?:第\s*(\d{1,3})\s*题\s*[:：、.]?|(\d{1,3})\s*(?:[.．](?!\d)|[、)）]))\s*(?=\S)")
ANSWER = re.compile(r"(?:^|\n)\s*(?:【?参考答案】?|【?答案】?|【?解析】?)\s*[:：]?\s*")
HEADER = re.compile(r"^#{1,6}\s+(.+)")
FIELDS = {"题干", "题目", "问题", "内容", "question", "stem", "body", "content", "text", "prompt"}
ANSWER_FIELDS = {"答案", "参考答案", "解析", "answer", "explanation", "solution"}
TITLE_FIELDS = {"标题", "题号", "title", "id", "name"}


def decode(raw):
    for encoding in ("utf-8-sig", "gb18030", "utf-16"):
        try:
            if encoding == "utf-16" or b"\x00" not in raw:
                return raw.decode(encoding)
        except UnicodeError:
            pass
    raise ValueError("无法识别文字编码，请另存为 UTF-8。")


def normalize(text):
    return unicodedata.normalize("NFC", str(text or "")).replace("\r\n", "\n").strip()


CURRICULUM = json.loads((ROOT / "curriculum.json").read_text(encoding="utf-8"))

TOPICS = [
    ("数学", "二次函数", ("二次函数", "对称轴", "顶点式")),
    ("数学", "方程与不等式", ("一元二次", "解方程", "不等式", "判别式")),
    ("数学", "三角函数", ("三角函数", "正弦", "余弦", "正切")),
    ("数学", "数列", ("等差数列", "等比数列", "通项公式")),
    ("数学", "平面几何", ("三角形", "勾股定理", "圆周角", "平行四边形")),
    ("物理", "浮力与阿基米德原理", ("浮力", "阿基米德原理", "排开液体")),
    ("物理", "惯性与牛顿第一定律", ("惯性", "牛顿第一定律", "急刹车", "突然刹车")),
    ("物理", "受力分析", ("受力分析", "摩擦力", "支持力", "弹力")),
    ("物理", "电路", ("欧姆定律", "电路", "电阻", "电功率")),
    ("化学", "物质的量", ("物质的量", "摩尔质量", "阿伏加德罗")),
    ("生物", "细胞分裂", ("有丝分裂", "减数分裂", "染色体")),
    ("数学", "函数与导数", ("导数","单调区间","定义域","函数单调性","奇函数","偶函数")),
    ("数学", "圆锥曲线", ("椭圆","双曲线","抛物线","焦距")),
    ("数学", "概率统计", ("概率","随机变量","频率分布")),
    ("数学", "分数与运算", ("通分","分数加法","小数加减")),
    ("物理", "运动与力", ("牛顿第二定律","加速度","匀速直线运动","圆周运动")),
    ("物理", "动量与碰撞", ("动量守恒","动量","碰撞","冲量")),
    ("物理", "能量", ("机械能","动能定理","能量守恒")),
    ("物理", "电磁学", ("电磁感应","静电场","库仑定律","洛伦兹力")),
    ("化学", "化学平衡", ("化学平衡","平衡常数","勒夏特列")),
    ("化学", "化学反应", ("氧化还原","离子方程式","化学方程式","电解池")),
    ("化学", "有机化合物", ("官能团","乙烯","酯化")),
    ("生物", "细胞与代谢", ("光合作用","细胞呼吸","细胞器")),
    ("生物", "遗传与进化", ("等位基因","孟德尔","基因频率")),
    ("生物", "生态与稳态", ("生态系统","食物网","胰岛素","负反馈")),
]

def infer_tags(text):
    matched = [(subject, topic) for subject,topic,words in TOPICS if any(word in text for word in words)]
    labels = list(dict.fromkeys(value for pair in matched[:3] for value in pair))
    best, score = None, 0
    for unit in CURRICULUM:
        hits = [term for term in unit["terms"] if len(term) >= 2 and term in text]
        weight = sum(map(len, hits))
        if weight > score and (len(hits) >= 2 or any(len(term) >= 4 for term in hits)):
            best, score = unit, weight
    if best:
        labels.extend([best["subject"], best["label"]])
    return " / ".join(dict.fromkeys(labels))

def record(title, body, page, answer="", reason="", tags=""):
    body, answer = normalize(body), normalize(answer)
    return {"title": normalize(title)[:200] or body[:60] or "待校对内容", "body": body, "answer": answer,
            "page": page, "reason": reason, "tags": (normalize(tags) or infer_tags(title+" "+body))[:300]}


def text_records(text, page, mode, reason=""):
    text = normalize(text)
    if not text:
        return [record(f"第 {page} 页", "", page, reason=reason or "没有识别到文字，请对照原图补充。")]
    standalone = re.search(r"(?m)^\s*(?:参考答案|答案汇总|答案)\s*[:：]?\s*$", text) if mode in ("auto", "questions", "qa") else None
    if standalone:
        before = text[:standalone.start()].strip()
        answers = text[standalone.end():].strip()
        first_answer = QUESTION.match(answers)
        if first_answer or (len(list(QUESTION.finditer(before))) > 1 and not QUESTION.search(answers)):
            result = text_records(before, page, mode, reason) if before else []
            result.append(record("独立答案区", answers, page, reason="请核对答案区与题号的对应关系。" + reason))
            return result
    matches = list(QUESTION.finditer(text)) if mode in ("auto", "questions", "qa") else []
    if matches:
        rows = []
        for i, match in enumerate(matches):
            fragment = text[match.end():matches[i+1].start() if i+1 < len(matches) else len(text)].strip()
            answer_match = ANSWER.search(fragment)
            body = fragment[:answer_match.start()] if answer_match else fragment
            answer = fragment[answer_match.end():] if answer_match else ""
            if body.strip():
                rows.append(record("第 " + (match.group(1) or match.group(2)) + " 题", body, page, answer, reason))
        if rows:
            if text[:matches[0].start()].strip():
                prefix = text[:matches[0].start()].strip()
                rows.insert(0, record("试卷说明", prefix, page, reason=reason))
            return rows
    if mode in ("questions", "auto", "qa"):
        answer_match = ANSWER.search(text)
        if answer_match and answer_match.start() > 0:
            body = text[:answer_match.start()].strip()
            return [record(body[:50], body, page, text[answer_match.end():], reason)]
    if mode == "questions":
        reason = reason or "未发现明确题号，请确认拆题边界。"
    sections = re.split(r"\n\s*\n", text)
    rows, buffer, heading = [], "", ""
    for section in sections:
        if HEADER.match(section.strip()):
            if buffer:
                rows.append(record(heading or buffer[:50], buffer, page, reason=reason))
            heading = HEADER.match(section.strip()).group(1)
            buffer = section
        elif buffer and len(buffer) + len(section) > 1200:
            rows.append(record(heading or buffer[:50], buffer, page, reason=reason))
            buffer = section
        else:
            buffer += ("\n\n" if buffer else "") + section
    if buffer:
        rows.append(record(heading or buffer[:50], buffer, page, reason=reason))
    return rows or [record(text[:50], text, page, reason=reason)]


def structured_rows(rows, page=1):
    for index, row in enumerate(rows, 1):
        if not isinstance(row, dict):
            if str(row).strip():
                yield record(f"第 {index} 条", row, page)
            continue
        fields = {normalize(key).lower(): normalize(value) for key, value in row.items()}
        body = next((value for key, value in fields.items() if key in FIELDS and value), "")
        answer = "\n".join(value for key, value in fields.items() if key in ANSWER_FIELDS and value)
        title = next((value for key, value in fields.items() if key in TITLE_FIELDS and value), "")
        tags = " / ".join(value for key, value in fields.items() if key in {"学科", "知识点", "章节", "年级", "标签", "tags", "subject", "topic"} and value)
        if not body:
            body = "\n".join(f"{key}: {value}" for key, value in fields.items() if key not in ANSWER_FIELDS and value)
        if body:
            item = record(title or f"第 {index} 条", body, page, answer, tags=tags)
            item["caption"] = fields.get("caption") or fields.get("图形条件", "")
            yield item


VISION = ROOT.parent / "MacOS" / "ZhikuVision"

def vision_available():
    return sys.platform == "darwin" and VISION.is_file() and os.access(VISION, os.X_OK)


def rapid_available():
    return (ROOT / "portable_ocr.py").is_file() and importlib.util.find_spec("rapidocr_onnxruntime") is not None


def ocr_available():
    if vision_available() or rapid_available():
        return True
    return os.name == "nt" and (ROOT / "windows_ocr.ps1").is_file()


def recognize(image):
    if rapid_available():
        try:
            from portable_ocr import read
            text = read(image)
            if text:
                return text, "RapidOCR 已在本机识别，请核对公式、图示与题号。"
        except Exception:
            # A missing native dependency must not prevent the Windows OCR fallback.
            pass
    if vision_available():
        with tempfile.TemporaryDirectory(prefix="zhiku-vision-") as temp:
            target = Path(temp) / "page.png"
            page = image.convert("RGB")
            page.thumbnail((3200, 3200))
            page.save(target)
            try:
                result = subprocess.run([str(VISION), str(target)], capture_output=True,
                                        encoding="utf-8", check=True, timeout=90)
            except (OSError, subprocess.SubprocessError):
                return "", "Apple Vision 识别失败，请重试或手动校对。"
            text = re.sub(r"(?<=[一-鿿]) +(?=[一-鿿])", "", result.stdout.strip())
            if not text:
                return "", "未识别到文字，请使用清晰的正面照片。"
            return text, "Apple Vision 已在本机识别，请核对公式、图示与题号。"
    if os.name == "nt":
        # The operating system OCR engine runs locally. Keep the original image for comparison.
        with tempfile.TemporaryDirectory(prefix="rag-ocr-") as temp:
            target = Path(temp) / "page.png"
            image = image.convert("RGB")
            image.thumbnail((2500, 2500))
            image.save(target)
            command = ["powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File",
                       str(ROOT / "windows_ocr.ps1"), "-ImagePath", str(target)]
            try:
                result = subprocess.run(command, capture_output=True, encoding="utf-8", errors="replace",
                                        timeout=90, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0), check=True)
                data = json.loads(result.stdout)
                recognized = re.sub(r"(?<=[\u3400-\u9fff]) +(?=[\u3400-\u9fff])", "", data["text"])
                recognized = re.sub(r"(?m)^(\s*\d{1,3})\s*·\s*", r"\1. ", recognized)
                return recognized, "系统 OCR 已提取文字，请核对公式、图示和题目边界。"
            except (OSError, subprocess.SubprocessError, ValueError, KeyError) as exc:
                return "", "本地 OCR 未完成，请检查系统识别语言或手动校对。"
    return "", "当前设备未准备图像识别组件，请先手动校对。"


def word_text(node):
    """Read Word text and common Office Math structures in document order."""
    kind = node.tag.rsplit("}", 1)[-1]
    if kind == "t":
        return node.text or ""
    if kind in ("br", "cr"):
        return "\n"
    if kind == "tab":
        return "\t"
    if kind.endswith("Pr"):
        return ""
    if kind in ("f", "rad", "sSup", "sSub", "sSubSup"):
        parts = {child.tag.rsplit("}",1)[-1]:word_text(child) for child in node}
        if kind == "f":
            return r"\frac{%s}{%s}" % (parts.get("num",""), parts.get("den",""))
        base = parts.get("e","")
        if kind == "rad":
            degree = "["+parts["deg"]+"]" if parts.get("deg") else ""
            return r"\sqrt%s{%s}" % (degree,base)
        if "sub" in parts:
            base += "_{" + parts["sub"] + "}"
        if "sup" in parts:
            base += "^{" + parts["sup"] + "}"
        return base
    content = "".join(word_text(child) for child in node)
    if kind == "oMath":
        return "$" + content + "$"
    return content


def pdf_regions(page, textpage, text):
    """Only infer single-column question bands with unambiguous text coordinates."""
    try:
        if page.get_rotation() or len(text)!=textpage.count_chars():
            return {}
        markers = list(QUESTION.finditer(text))
        if not 2 <= len(markers) <= 80:
            return {}
        width, height = page.get_size()
        starts = []
        for marker in markers:
            pos = marker.start(1) if marker.group(1) else marker.start(2)
            left, _, _, top = textpage.get_charbox(pos)
            y = max(0,round((height-top-3)*10000/height))
            if left>width*.32 or (starts and y-starts[-1][1]<300) or y>=9850:
                return {}
            starts.append(("第 "+(marker.group(1) or marker.group(2))+" 题",y))
        if len(set(name for name,_ in starts))!=len(starts):
            return {}
        return {name:[0,y,10000,end] for (name,y),(_,end) in zip(starts, starts[1:]+[("",10000)])}
    except (ValueError, IndexError, AttributeError, RuntimeError):
        return {}


def pages(path, mode, start=1, read_image=recognize):
    suffix = path.suffix.lower()
    if suffix in IMAGES:
        from PIL import Image, ImageOps
        if suffix in (".heic", ".heif"):
            try:
                from pillow_heif import register_heif_opener
                register_heif_opener()
            except ImportError:
                raise ValueError("此设备尚未准备 HEIC 组件，请将照片另存为 JPG 后导入。")
        with Image.open(path) as image:
            for i in range(start-1, min(getattr(image, "n_frames", 1), 500)):
                image.seek(i)
                photo = ImageOps.exif_transpose(image)
                text, warning = read_image(enhance(photo))
                rows = text_records(text, i + 1, mode, warning)
                figures.attach_page(rows, photo, i + 1, scanned=True)
                yield i + 1, rows
        return
    if suffix == ".pdf":
        import pypdfium2 as pdfium
        with pdf_lock:
            doc = pdfium.PdfDocument(str(path))
        try:
            with pdf_lock:
                count = len(doc)
                metadata = doc.get_metadata_value("Keywords")
                answers = set(metadata[8:].split(",")) if metadata.startswith("answers=") else set()
            for i in range(start-1, count):
                with pdf_lock:
                    page = doc[i]
                    textpage = page.get_textpage()
                    try:
                        text = textpage.get_text_range()
                        regions = pdf_regions(page,textpage,text)
                    finally:
                        textpage.close()
                    photo = None
                    scanned = len(text.strip()) < 15
                    graphic = False
                    if not scanned:
                        for obj in page.get_objects(filter=[pdfium.raw.FPDF_PAGEOBJ_IMAGE, pdfium.raw.FPDF_PAGEOBJ_PATH]):
                            try:
                                left, bottom, right, top = obj.get_bounds()
                            except (AttributeError,RuntimeError):
                                continue
                            if right-left >= 35 and top-bottom >= 25:
                                graphic = True
                                break
                    if scanned or graphic or figures.REFERENCE.search(text):
                        bitmap = page.render(scale=min(2, 3000/max(page.get_size())))
                        try:
                            photo = bitmap.to_pil().copy()
                        finally:
                            bitmap.close()
                    page.close()
                warning = ""
                if scanned:
                    extracted, warning = read_image(enhance(photo))
                    numbers = QUESTION.findall(extracted)
                    if ("系统 OCR 已提取" in warning and mode != "text" and len(numbers) <= 1
                            and (numbers or str(i+1) in answers or not extracted.strip())):
                        # Shadow normalization can erase faint ink. Compare with the intact scan.
                        original, original_warning = read_image(photo)
                        if len(set(QUESTION.findall(original))) > len(set(numbers)) or (not extracted and original):
                            extracted, warning = original, original_warning
                    text = extracted or text
                if str(i+1) in answers and mode != "text":
                    text = re.sub(r"^\s*(?:参考答案|答案汇总|答案)\s*[:：]?\s*", "", text)
                    rows = [record("独立答案区", text, i+1, reason="请核对答案区与题号的对应关系。" + warning)]
                else:
                    rows = text_records(text, i+1, mode, warning)
                if photo is not None:
                    figures.attach_page(rows, photo, i+1, scanned or graphic, regions)
                yield i+1, rows
        finally:
            with pdf_lock:
                doc.close()
        return
    if suffix not in (".xlsx",) and start > 1:
        return
    if suffix == ".docx":
        from docx import Document
        doc = Document(path)
        text = "\n".join(word_text(p._p) for p in doc.paragraphs)
        has_math = bool(doc.element.xpath(".//m:oMath"))
        rows = text_records(text, 1, mode, "请对照 Word 原文核对内嵌公式和图示。" if doc.inline_shapes or has_math else "") if text else []
        if not rows and doc.inline_shapes:
            rows.append(record("Word 配图", "", 1, reason="请补充题干。"))
        # Assign inline pictures only when the enclosing question number is unique.
        title = ""
        for paragraph in doc.paragraphs:
            markers = list(QUESTION.finditer(word_text(paragraph._p)))
            if markers:
                title = "第 " + (markers[-1].group(1) or markers[-1].group(2)) + " 题"
            links = paragraph._p.xpath(".//a:blip/@r:embed")
            if not links:
                continue
            targets = rows if len(rows)==1 else [r for r in rows if r["title"]==title]
            if len(targets)!=1 or len(markers)>1:
                for target in targets or rows:
                    target["pending"] = True
                continue
            target = targets[0]
            target["pending"] = True
            for link in links:
                pictures = target.setdefault("figures", [])
                if len(pictures) >= figures.MAX_FIGURES:
                    break
                try:
                    pictures.append(figures.make(figures.decode(doc.part.related_parts[link].blob), 1))
                except (KeyError, ValueError, OSError):
                    target["reason"] = "请从 Word 原文补充配图。"
        for table in doc.tables:
            for row in table.rows:
                value = " | ".join("\n".join(word_text(p._p) for p in cell.paragraphs) for cell in row.cells)
                if value.strip(" |"):
                    rows.append(record(value[:60], value, 1, reason="请核对表格内的公式。" if has_math else ""))
        yield 1, rows or [record("待校对文档", "", 1, reason="没有提取到正文。")]
        return
    if suffix == ".xlsx":
        from openpyxl import load_workbook
        workbook = load_workbook(path, read_only=True, data_only=True)
        try:
            for page, sheet in enumerate(workbook.worksheets, 1):
                if page < start:
                    continue
                iterator = sheet.iter_rows(values_only=True)
                header = next(iterator, None)
                if not header:
                    continue
                names = [str(item or f"列{i+1}") for i, item in enumerate(header)]
                yield page, list(structured_rows((dict(zip(names, row)) for row in iterator), page))
        finally:
            workbook.close()
        return
    raw = decode(path.read_bytes())
    if suffix == ".csv":
        try:
            dialect = csv.Sniffer().sniff(raw[:4096], delimiters=",;\t")
        except csv.Error:
            dialect = "excel"
        yield 1, list(structured_rows(csv.DictReader(io.StringIO(raw), dialect=dialect)))
    elif suffix in (".json", ".jsonl"):
        value = [json.loads(line) for line in raw.splitlines() if line.strip()] if suffix == ".jsonl" else json.loads(raw)
        if isinstance(value, dict):
            value = next((value[key] for key in ("questions", "items", "records") if isinstance(value.get(key), list)), [value])
        if not isinstance(value, list):
            raise ValueError("JSON 题库应是题目数组或包含 questions / items / records 的对象。")
        yield 1, list(structured_rows(value))
    else:
        yield 1, text_records(raw, 1, mode)
