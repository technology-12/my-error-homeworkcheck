from __future__ import annotations

import contextlib
import hashlib
import json
import re
import shutil
import sqlite3
import threading
import time
import uuid
import unicodedata
import zipfile
from collections import defaultdict
from pathlib import Path

import figures
import figure_ai
from embeddings import Embeddings, MODEL
from parsers import QUESTION, infer_tags, SUPPORTED, normalize, pages, ocr_available, recognize, vision_available, rapid_available
from ocr_engine import AdvancedOCR

MODES = {"auto", "questions", "text", "qa"}
LIMIT = 100 * 1024 * 1024


def uid():
    return uuid.uuid4().hex


def tokenize(text):
    values = re.findall(r"[\u3400-\u9fff]+|[a-z0-9]+", unicodedata.normalize("NFKC",normalize(text)).lower())
    tokens = []
    for value in values:
        if "\u3400" <= value[0] <= "\u9fff":
            tokens.extend(value)
            tokens.extend(value[i:i+2] for i in range(len(value)-1))
        else:
            tokens.append(value)
    return " ".join(tokens)


def digest(body):
    return hashlib.sha256(re.sub(r"\s+", "", normalize(body).lower()).encode()).hexdigest()


class Catalog:
    def __init__(self, root, start=True, recover=True):
        self.root = Path(root).resolve()
        self.root.mkdir(parents=True, exist_ok=True)
        self.files = self.root / "originals"
        self.files.mkdir(exist_ok=True)
        self.db = self.root / "catalog.sqlite"
        self.embedding = Embeddings(self.root)
        self.ocr = AdvancedOCR(self.root)
        self.wake = threading.Event()
        self.stop = threading.Event()
        self.job = threading.RLock()
        self.run_lock = threading.Lock()
        self.active = None
        self.model_job = threading.Lock()
        self.index_job = False
        with self.connect() as conn:
            conn.executescript("""
            PRAGMA journal_mode=WAL;
            CREATE TABLE IF NOT EXISTS libraries(id TEXT PRIMARY KEY,name TEXT NOT NULL,mode TEXT NOT NULL,created REAL NOT NULL);
            CREATE TABLE IF NOT EXISTS documents(id TEXT PRIMARY KEY,library TEXT NOT NULL REFERENCES libraries(id) ON DELETE CASCADE,
                name TEXT NOT NULL,storage TEXT NOT NULL,sha TEXT NOT NULL,size INTEGER NOT NULL,status TEXT NOT NULL,
                page INTEGER DEFAULT 0,error TEXT DEFAULT '',created REAL NOT NULL, UNIQUE(library,sha));
            CREATE TABLE IF NOT EXISTS items(id TEXT PRIMARY KEY,library TEXT NOT NULL REFERENCES libraries(id) ON DELETE CASCADE,
                document TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,page INTEGER NOT NULL,title TEXT NOT NULL,body TEXT NOT NULL,
                answer TEXT NOT NULL,tags TEXT NOT NULL,reason TEXT NOT NULL,hash TEXT NOT NULL,updated REAL NOT NULL);
            CREATE INDEX IF NOT EXISTS items_library ON items(library,document,page);
            CREATE INDEX IF NOT EXISTS items_hash ON items(library,hash);
            CREATE TABLE IF NOT EXISTS vectors(item TEXT PRIMARY KEY REFERENCES items(id) ON DELETE CASCADE,provider TEXT NOT NULL,vector BLOB NOT NULL);
            CREATE VIRTUAL TABLE IF NOT EXISTS search_index USING fts5(id UNINDEXED,library UNINDEXED,terms);
            """)
            conn.execute("BEGIN IMMEDIATE")
            figures.install(conn)
            figure_ai.install(conn)
            if recover:
                conn.execute("UPDATE documents SET status='queued' WHERE status='running'")
        if start:
            threading.Thread(target=self.loop, daemon=True, name="document-worker").start()

    @contextlib.contextmanager
    def connect(self):
        conn = sqlite3.connect(self.db, timeout=30)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys=ON")
        try:
            with conn:
                yield conn
        finally:
            conn.close()

    def get_library(self, key):
        with self.connect() as conn:
            row = conn.execute("SELECT * FROM libraries WHERE id=?", (key,)).fetchone()
        if not row:
            raise ValueError("知识库不存在。")
        return dict(row)

    def create(self, name, mode="auto"):
        name = normalize(name)
        if not name or len(name) > 80 or mode not in MODES:
            raise ValueError("请填写 1～80 字的知识库名称并选择构建方式。")
        key = uid()
        with self.connect() as conn:
            conn.execute("INSERT INTO libraries VALUES(?,?,?,?)", (key, name, mode, time.time()))
        return self.get_library(key)

    def rename(self, key, name):
        name = normalize(name)
        if not name or len(name) > 80:
            raise ValueError("知识库名称应为 1～80 字。")
        with self.connect() as conn:
            if not conn.execute("UPDATE libraries SET name=? WHERE id=?", (name,key)).rowcount:
                raise ValueError("知识库不存在。")
        return self.get_library(key)

    def libraries(self):
        with self.connect() as conn:
            rows = conn.execute("""
                SELECT l.*, (SELECT count(*) FROM documents WHERE library=l.id) files,
                (SELECT count(*) FROM items WHERE library=l.id) items,
                (SELECT count(*) FROM documents WHERE library=l.id AND status IN ('queued','running')) jobs,
                (SELECT count(*) FROM items WHERE library=l.id AND reason!='') review
                FROM libraries l ORDER BY l.created DESC
            """).fetchall()
        return [dict(row) for row in rows]

    def document(self, key):
        with self.connect() as conn:
            row = conn.execute("SELECT * FROM documents WHERE id=?", (key,)).fetchone()
        if not row:
            raise ValueError("资料已不存在。")
        return dict(row)

    def file(self, key):
        row = self.document(key)
        return self.files / row["storage"], row["name"]

    def upload(self, library, name, source, size, auto=False):
        self.get_library(library)
        name = Path(name.replace("\\", "/")).name[:200]
        suffix = Path(name).suffix.lower()
        if suffix not in SUPPORTED or not name:
            raise ValueError("该文件格式暂未支持。")
        if not 0 < size <= LIMIT:
            raise ValueError("单个文件需在 100 MB 以内。")
        key = uid()
        storage = key + suffix
        temp = self.files / (storage + ".part")
        final = self.files / storage
        sha = hashlib.sha256()
        try:
            with temp.open("wb") as out:
                remaining = size
                while remaining:
                    block = source.read(min(1024 * 1024, remaining))
                    if not block:
                        raise ValueError("上传中断，请重试。")
                    out.write(block)
                    sha.update(block)
                    remaining -= len(block)
            with self.job, self.connect() as conn:
                existing = conn.execute("SELECT * FROM documents WHERE library=? AND sha=?",
                                        (library, sha.hexdigest())).fetchone()
                if existing:
                    return {"duplicate": True, "document": dict(existing)}
                temp.replace(final)
                conn.execute("INSERT INTO documents(id,library,name,storage,sha,size,status,created) VALUES(?,?,?,?,?,?,?,?)",
                             (key, library, name, storage, sha.hexdigest(), size, "queued" if auto else "pending", time.time()))
            if auto:
                self.wake.set()
            return {"duplicate": False, "document": self.document(key)}
        except Exception:
            final.unlink(missing_ok=True)
            raise
        finally:
            temp.unlink(missing_ok=True)

    def detail(self, library):
        result = self.get_library(library)
        with self.connect() as conn:
            result["documents"] = [dict(row) for row in conn.execute("SELECT d.*, (SELECT count(*) FROM items WHERE document=d.id) items FROM documents d WHERE library=? ORDER BY created DESC", (library,))]
            stats = conn.execute("""SELECT count(*) items,coalesce(sum(reason!=''),0) review,
                    coalesce(sum(body!='' OR caption!='' OR EXISTS(SELECT 1 FROM figures f WHERE f.item=items.id)),0) AS "indexed",coalesce(sum(body!='' AND answer='' AND title NOT IN ('独立答案区','试卷说明')),0) missing_answers,
                    coalesce(sum(body=''),0) empty_body,
                    coalesce(sum(body!='' AND tags=''),0) untagged,
                    coalesce(sum(visual LIKE '?%'),0) figure_review,
                    coalesce(sum(visual!='' AND visual NOT LIKE '?%'),0) illustrated,
                    count(*)-count(DISTINCT CASE WHEN body!='' THEN hash||visual ELSE id END) duplicates
                    FROM items WHERE library=?""", (library,)).fetchone()
            result["stats"] = dict(stats)
            result["stats"]["semantic"] = conn.execute("SELECT count(*) FROM vectors v JOIN items i ON i.id=v.item WHERE i.library=? AND provider=?", (library, MODEL)).fetchone()[0]
        return result

    def queue(self, library):
        self.get_library(library)
        with self.connect() as conn:
            conn.execute("UPDATE documents SET status='queued',error='' WHERE library=? AND status IN ('pending','paused','error')", (library,))
        self.wake.set()

    def change_job(self, key, action):
        with self.connect() as conn:
            row = conn.execute("SELECT status FROM documents WHERE id=?", (key,)).fetchone()
            if not row:
                raise ValueError("资料已不存在。")
            allowed = {"pause": ({"queued", "running"}, "paused"), "resume": ({"pending", "paused", "error"}, "queued")}
            if action not in allowed or row["status"] not in allowed[action][0]:
                raise ValueError("当前任务状态无法执行这个操作。")
            conn.execute("UPDATE documents SET status=?,error='' WHERE id=?", (allowed[action][1], key))
        self.wake.set()

    def loop(self):
        while not self.stop.is_set():
            if not self.run_one():
                self.wake.wait(1)
                self.wake.clear()

    def run_one(self):
        with self.run_lock:
            with self.connect() as conn:
                row = conn.execute("SELECT d.*,l.mode FROM documents d JOIN libraries l ON d.library=l.id WHERE status='queued' ORDER BY d.created LIMIT 1").fetchone()
                if not row:
                    return False
                row = dict(row)
                changed = conn.execute("UPDATE documents SET status='running' WHERE id=? AND status='queued'", (row["id"],))
                if not changed.rowcount:
                    return True
            self.active = row["id"]
            try:
                had_page = row["page"] > 0
                for page, entries in pages(self.files / row["storage"], row["mode"], row["page"] + 1, self.read_image):
                    if self.stop.is_set() or self.document(row["id"])["status"] != "running":
                        return True
                    prepared = [(entry, self.vector_for(entry)) for entry in entries]
                    with self.connect() as conn:
                        status = conn.execute("SELECT status FROM documents WHERE id=?", (row["id"],)).fetchone()
                        if not status or status[0] != "running":
                            return True
                        for entry, vector in prepared:
                            self.insert_item(conn, row, entry, page, vector)
                        conn.execute("UPDATE documents SET page=? WHERE id=?", (page, row["id"]))
                    had_page = True
                if not had_page:
                    raise ValueError("未提取到可用内容，请检查文件。")
                with self.connect() as conn:
                    conn.execute("BEGIN IMMEDIATE")
                    if not conn.execute("SELECT 1 FROM documents WHERE id=? AND status='running'", (row["id"],)).fetchone():
                        return True
                    self.match_answers(conn, row)
                    state = "review" if conn.execute("SELECT 1 FROM items WHERE document=? AND reason!='' LIMIT 1", (row["id"],)).fetchone() else "ready"
                    conn.execute("UPDATE documents SET status=?,error='' WHERE id=? AND status='running'", (state, row["id"]))
            except Exception as exc:
                with self.connect() as conn:
                    conn.execute("UPDATE documents SET status='error',error=? WHERE id=? AND status='running'",
                                 (str(exc)[:240] or "解析失败", row["id"]))
            finally:
                self.active = None
            return True

    def match_answers(self, conn, doc):
        # Wait for the last page so repeated question numbers can be detected.
        sections = conn.execute("SELECT * FROM items WHERE document=? AND title='独立答案区' AND reason LIKE '请核对答案区%'",
                                (doc["id"],)).fetchall()
        if not sections:
            return
        questions = defaultdict(list)
        for row in conn.execute("SELECT id,title FROM items WHERE document=?", (doc["id"],)):
            if re.fullmatch(r"第 \d+ 题", row["title"]):
                questions[row["title"]].append(row["id"])
        candidates = defaultdict(list)
        remaining = {}
        for section in sections:
            text = section["body"]
            markers = list(QUESTION.finditer(text))
            if not markers or text[:markers[0].start()].strip():
                continue
            remaining[section["id"]] = len(markers)
            for index, marker in enumerate(markers):
                end = markers[index+1].start() if index+1 < len(markers) else len(text)
                title = "第 " + (marker.group(1) or marker.group(2)) + " 题"
                candidates[title].append((section["id"], section["page"], text[marker.end():end].strip()))
        for title, answers in candidates.items():
            if len(answers) != 1 or len(questions[title]) != 1:
                continue
            section_id, page, answer = answers[0]
            row = conn.execute("SELECT * FROM items WHERE id=?", (questions[title][0],)).fetchone()
            if not answer or row["answer"] or len(answer) > 100000 or row["page"] > page:
                continue
            reason = f"按题号匹配自第 {page} 页，请核对答案。" + row["reason"]
            conn.execute("UPDATE items SET answer=?,reason=?,updated=? WHERE id=?", (answer, reason, time.time(), row["id"]))
            conn.execute("UPDATE search_index SET terms=? WHERE id=?",
                         (tokenize(" ".join([title, row["body"], answer, row["tags"], row["caption"]])), row["id"]))

            remaining[section_id] -= 1
        if not any(remaining.values()) and remaining and len(candidates) < len(questions):
            pages_hint = "、".join(str(section["page"]) for section in sections)
            for title, keys in questions.items():
                if title not in candidates:
                    for key in keys:
                        conn.execute("""UPDATE items SET reason=? || reason,updated=?
                                        WHERE id=? AND answer=''""",
                                     (f"未匹配到答案，请对照第 {pages_hint} 页补充。", time.time(), key))
        # The original page stays in the source file. Keep unresolved blocks for review.
        for section_id, count in remaining.items():
            if count == 0:
                conn.execute("DELETE FROM search_index WHERE id=?", (section_id,))
                conn.execute("DELETE FROM items WHERE id=?", (section_id,))

    def read_image(self, image):
        return self.ocr.recognize(image, recognize)

    def vector_for(self, entry):
        if not (entry.get("body") or entry.get("caption")):
            return None
        try:
            return self.embedding.encode(" ".join([entry.get("title",""), entry["body"], entry.get("caption",""), entry.get("tags","")]))
        except Exception:
            self.embedding.state = "error"
            self.embedding.message = "本地语义计算失败，已保留关键词索引。请在设置中重试。"
            return None

    def insert_item(self, conn, doc, entry, page, vector=None, key=None):
        key = key or uid()
        title = str(entry.get("title") or "未命名")[:200]
        body = str(entry.get("body") or "")[:100000]
        answer = str(entry.get("answer") or "")[:100000]
        tags = str(entry.get("tags") or "")[:300]
        reason = str(entry.get("reason") or "")[:500]
        caption = normalize(entry.get("caption", ""))[:1000]
        conn.execute("INSERT INTO items(id,library,document,page,title,body,answer,tags,reason,hash,updated,caption) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
                     (key, doc["library"], doc["id"], page, title, body, answer, tags, reason, digest(body), time.time(), caption))
        pictures = entry.get("figures", [])
        pending = entry.get("pending", bool(figures.REFERENCE.search(body) and not pictures))
        if pictures or pending:
            figures.save(conn, key, pictures, pending)
        self.index(conn, key, doc["library"], title, body, answer, tags, vector, fresh=True)
        return key

    def index(self, conn, key, library, title, body, answer, tags, vector, *, fresh=False):
        if not fresh:
            conn.execute("DELETE FROM search_index WHERE id=?", (key,))
            conn.execute("DELETE FROM vectors WHERE item=?", (key,))
        caption = conn.execute("SELECT caption FROM items WHERE id=?", (key,)).fetchone()[0]
        if body.strip() or caption:
            conn.execute("INSERT INTO search_index VALUES(?,?,?)", (key, library, tokenize(" ".join([title, body, answer, tags, caption]))))
            if vector:
                conn.execute("INSERT INTO vectors VALUES(?,?,?)", (key, MODEL, vector))

    def items(self, library, document="", review=False, offset=0, limit=40, issue="", complete=False):
        self.get_library(library)
        conditions, args = ["i.library=?"], [library]
        if complete:
            conditions.append("i.document IN (SELECT id FROM documents WHERE status IN ('ready','review'))")
        if document:
            conditions.append("i.document=?")
            args.append(document)
        if review:
            conditions.append("i.reason!=''")
        filters = {
            "missing": "i.answer='' AND i.body!='' AND i.title NOT IN ('独立答案区','试卷说明')",
            "empty": "i.body=''",
            "untagged": "i.tags='' AND i.body!=''",
            "figure_review": "i.visual LIKE '?%'",
            "illustrated": "i.visual!='' AND i.visual NOT LIKE '?%'",
            "duplicates": """i.body!='' AND EXISTS (SELECT 1 FROM items other WHERE
                other.library=i.library AND other.hash=i.hash AND other.visual=i.visual AND other.id!=i.id)""",
        }
        if issue:
            if issue not in filters:
                raise ValueError("未知的校对筛选条件。")
            conditions.append(filters[issue])
        order = "i.hash, i.updated DESC,i.id" if issue == "duplicates" else "i.updated DESC,i.id"
        where = " AND ".join(conditions)
        with self.connect() as conn:
            total = conn.execute("SELECT count(*) FROM items i WHERE " + where, args).fetchone()[0]
            rows = conn.execute("SELECT i.*,d.name source FROM items i JOIN documents d ON d.id=i.document WHERE " +
                                where + " ORDER BY " + order + " LIMIT ? OFFSET ?", (*args, min(100,max(1,limit)), max(0,offset))).fetchall()
            return {"total": total, "items": [dict(row, figures=figures.metadata(conn,row["id"])) for row in rows]}

    def edit_item(self, key, values):
        title, body = normalize(values.get("title")), normalize(values.get("body"))
        answer, tags = normalize(values.get("answer")), normalize(values.get("tags"))
        if not title or len(title) > 200 or len(body) > 100000 or len(answer) > 100000 or len(tags) > 300:
            raise ValueError("请填写有效标题和正文。")

        with self.job, self.connect() as conn:
            conn.execute("BEGIN IMMEDIATE")
            row = conn.execute("SELECT * FROM items WHERE id=?", (key,)).fetchone()
            if not row:
                raise ValueError("内容已不存在。")
            if "updated" in values and values["updated"] != row["updated"]:
                raise ValueError("此条内容已在其他设备更新，请刷新后再校对。")
            caption = normalize(values.get("caption",row["caption"]))
            if len(caption)>1000:
                raise ValueError("图形描述不超过 1000 字。")
            if "figures" in values:
                pictures = figures.edit(conn, row, values["figures"], self.files)
                pending = not values.get("figuresConfirmed") and bool(pictures or figures.REFERENCE.search(body) or row["visual"])
                figures.save(conn,key,pictures,pending)
            elif not row["visual"] and body != row["body"] and figures.REFERENCE.search(body):
                figures.save(conn,key,[],True)
            if not body and not conn.execute("SELECT 1 FROM figures WHERE item=?",(key,)).fetchone():
                raise ValueError("请填写题干或附上本题图片。")
            conn.execute("UPDATE items SET caption=? WHERE id=?", (caption,key))
            vector = self.vector_for({"title":title,"body":body,"tags":tags,"caption":caption})
            reason = "" if values.get("confirmed") else row["reason"] or "标记为待校对。"
            if reason:
                conn.execute("UPDATE documents SET status='review' WHERE id=? AND status='ready'", (row["document"],))
            conn.execute("UPDATE items SET title=?,body=?,answer=?,tags=?,reason=?,hash=?,updated=? WHERE id=?",
                         (title,body,answer,tags,reason,digest(body),time.time(),key))
            self.index(conn, key, row["library"], title, body, answer, tags, vector)
            if not conn.execute("SELECT 1 FROM items WHERE document=? AND reason!=''", (row["document"],)).fetchone():
                conn.execute("UPDATE documents SET status='ready' WHERE id=? AND status='review'", (row["document"],))

    def organize(self, library, payload):
        action = payload.get("action")
        selected = payload.get("items")
        if not isinstance(selected, list) or not 1 <= len(selected) <= 50:
            raise ValueError("请选择 1 到 50 条内容。")
        with self.job, self.connect() as conn:
            conn.execute("BEGIN IMMEDIATE")
            rows = []
            seen = set()
            for ref in selected:
                if not isinstance(ref, dict) or ref["id"] in seen:
                    raise ValueError("选中的题目重复或无效。")
                seen.add(ref["id"])
                row = conn.execute("""SELECT i.* FROM items i JOIN documents d ON d.id=i.document
                    WHERE i.library=? AND i.id=? AND d.status IN ('ready','review')""",
                    (library,ref["id"])).fetchone()
                if not row or row["updated"] != ref["updated"]:
                    raise ValueError("资料仍在处理或已更新，请刷新后重新选择。")
                rows.append(dict(row))
            first = rows[0]
            if action == "tag":
                label = normalize(payload.get("tag"))
                if not label:
                    raise ValueError("请选择知识点或填写标签。")
                for row in rows:
                    row["tags"] = " / ".join(dict.fromkeys(filter(None, (row["tags"]+" / "+label).split(" / "))))
            elif action == "split" and len(rows) == 1:
                parts = payload.get("parts")
                if not isinstance(parts, list) or len(parts)!=2 or not all(isinstance(part,str) for part in parts):
                    raise ValueError("请检查拆题位置。")
                left, right = parts
                if not left.strip() or not right.strip() or left+right != first["body"]:
                    raise ValueError("请在两道题之间放置光标。")
                first["body"] = left.strip()
                first["reason"] = "已拆分，请核对答案和标签。" + first["reason"]
                new = dict(first, title="拆分题", body=right.strip(), answer="", tags=infer_tags(right))
                if first["visual"] or first["caption"]:
                    new.update(figures=figures.current(conn, first["id"]), pending=True)
                    conn.execute("UPDATE items SET visual='?'||id WHERE id=?", (first["id"],))
                self.insert_item(conn, {"id":first["document"], "library":library}, new,
                                 first["page"], self.vector_for(new))
            elif action == "merge" and len(rows) >= 2:
                if len({row["document"] for row in rows}) != 1:
                    raise ValueError("只能合并同一份资料的内容。")
                first["body"] = "\n\n".join(r["body"] for r in rows if r["body"])
                first["answer"] = "\n\n".join(r["answer"] for r in rows if r["answer"])
                first["tags"] = " / ".join(dict.fromkeys(filter(None, (r["tags"] for r in rows))))
                pages = "、".join(str(r["page"]) for r in rows)
                first["reason"] = "已合并原资料第 " + pages + " 页，请核对内容、配图与答案。"
                pictures = {}
                for row in rows:
                    for pic in figures.current(conn, row["id"]):
                        pictures.setdefault((pic["sha"],pic["page"]),pic)
                if pictures or any(row["visual"] for row in rows):
                    figures.save(conn,first["id"],list(pictures.values()),True)
                first["caption"] = "\n".join(dict.fromkeys(r["caption"] for r in rows if r["caption"]))
                if len(first["caption"])>1000:
                    raise ValueError("合并后图形描述过长，请精简。")
                conn.execute("UPDATE items SET caption=? WHERE id=?", (first["caption"],first["id"]))
                for other in rows[1:]:
                    conn.execute("DELETE FROM search_index WHERE id=?", (other["id"],))
                    conn.execute("DELETE FROM items WHERE id=?", (other["id"],))
                rows = [first]
            else:
                raise ValueError("请检查操作和选中条数。")
            if action != "tag":
                conn.execute("UPDATE documents SET status='review' WHERE id=?", (first["document"],))
            for row in rows:
                if len(row["tags"])>300 or len(row["body"])>100000 or len(row["answer"])>100000:
                    raise ValueError("内容超长，请减少本次合并或添加的标签。")
                conn.execute("UPDATE items SET body=?,answer=?,tags=?,reason=?,hash=?,updated=? WHERE id=?",
                             (row["body"],row["answer"],row["tags"],row["reason"],digest(row["body"]),time.time(),row["id"]))
                self.index(conn,row["id"],library,row["title"],row["body"],row["answer"],row["tags"],self.vector_for(row))

    def delete_document(self, key):
        with self.job, self.connect() as conn:
            if self.active == key:
                raise ValueError("请先暂停任务并等待当前页处理完成。")
            row = conn.execute("SELECT storage FROM documents WHERE id=?", (key,)).fetchone()
            if not row:
                raise ValueError("资料已不存在。")
            conn.execute("DELETE FROM search_index WHERE id IN (SELECT id FROM items WHERE document=?)", (key,))
            conn.execute("DELETE FROM documents WHERE id=?", (key,))
            storage = row["storage"]
        (self.files / storage).unlink(missing_ok=True)

    def delete_library(self, key):
        self.get_library(key)
        with self.job, self.connect() as conn:
            if self.active and conn.execute("SELECT 1 FROM documents WHERE library=? AND id=?", (key, self.active)).fetchone():
                raise ValueError("请先暂停构建并等待当前页完成。")
            files = [row[0] for row in conn.execute("SELECT storage FROM documents WHERE library=?", (key,))]
            conn.execute("DELETE FROM search_index WHERE library=?", (key,))
            conn.execute("DELETE FROM libraries WHERE id=?", (key,))
        for name in files:
            (self.files / name).unlink(missing_ok=True)

    def search(self, library, query, limit=12):
        return self.lookup(library, query, limit)["items"]

    def lookup(self, library, query, limit=12, similar="", answered=False, document="", complete=False, picture=None):
        self.get_library(library)
        with self.connect() as conn:
            excluded = ""
            features = [picture] if picture else []
            if similar:
                seed = conn.execute("SELECT body,tags,hash,visual,caption FROM items WHERE id=? AND library=?",
                                    (similar, library)).fetchone()
                features = [r[0] for r in conn.execute("SELECT feature FROM figures WHERE item=?", (similar,))] if seed else []
                if not seed or not (seed["body"] or seed["caption"] or features):
                    raise ValueError("请先补充题干。")
                query = " ".join([seed["tags"],seed["caption"],seed["body"]])
                excluded = seed["hash"] + seed["visual"]
            query = normalize(query)[:1000]
            features = [v for v in features if v and any(v)]
            if not query and not features:
                return {"items": [], "mode": "keyword"}
            terms = list(dict.fromkeys(tokenize(query).split()))
            search_terms = ([term for term in terms if len(term) > 1] or terms)[:100]
            conditions = ["i.library=?", "i.hash||i.visual!=?"]
            args = [library, excluded]
            if complete:
                conditions.append("i.document IN (SELECT id FROM documents WHERE status IN ('ready','review'))")
            if answered:
                conditions.append("i.answer!=''")
            if document:
                conditions.append("i.document=?")
                args.append(document)
            where = " AND ".join(conditions)
            scores = defaultdict(float)
            matches = defaultdict(list)
            if search_terms:
                expr = " OR ".join('"' + item + '"' for item in search_terms)
                hits = conn.execute("""SELECT i.id,bm25(search_index) rank FROM search_index
                    JOIN items i ON i.id=search_index.id WHERE search_index MATCH ? AND """ +
                    where + " ORDER BY rank LIMIT 150", (expr, *args))
                for rank, row in enumerate(hits, 1):
                    scores[row["id"]] += 1 / (60 + rank)
                    matches[row["id"]].append("关键词")
            mode = "keyword"
            vectors = conn.execute("""SELECT v.item,v.vector FROM vectors v JOIN items i ON i.id=v.item
                WHERE v.provider=? AND """ + where, (MODEL, *args))
            first = vectors.fetchmany(512)
            if first and query:
                mode = "fallback"
                try:
                    encoded = self.embedding.encode(query, query=True)
                    if encoded:
                        best = []
                        batch = first
                        while batch:
                            best.extend(self.embedding.similarities(encoded, batch))
                            best = sorted(best, key=lambda pair: pair[1], reverse=True)[:100]
                            batch = vectors.fetchmany(512)
                        if best:
                            mode = "hybrid"
                        # Penalize weak semantic neighbors while retaining independent keyword hits.
                        cutoff = max(0.4, best[0][1] - 0.12) if best else 1
                        for rank, (key, similarity) in enumerate(best, 1):
                            if similarity >= cutoff:
                                scores[key] += (1 + similarity) / (60 + rank)
                                matches[key].append("语义")
                except Exception:
                    mode = "fallback"
            if features:
                visual_scores = {}
                candidates = conn.execute("""SELECT f.item,f.feature FROM figures f
                    JOIN items i ON i.id=f.item WHERE """ + where, args)
                for candidate in candidates:
                    key = candidate["item"]
                    score = max(figures.similarity(v, candidate["feature"]) for v in features)
                    if score >= 0.50:
                        visual_scores[key] = max(visual_scores.get(key,0), score)
                for key, score in sorted(visual_scores.items(), key=lambda pair: -pair[1])[:100]:
                    scores[key] += 0.09 * score**3
                    matches[key].append("图形相似")
            query_hash = digest(query)
            # Full stems can rank outside a capped BM25 shortlist on large worksheets.
            if not similar and query:
                exact = conn.execute("SELECT i.id FROM items i WHERE i.hash=? AND " + where +
                                     " AND i.body!='' ORDER BY (i.answer!='') DESC, i.updated DESC LIMIT 100",
                                     (query_hash, *args))
                for row in exact:
                    scores[row["id"]] += 0.001
            topics = set(infer_tags(query).split(" / ")) - {"数学", "化学", "生物", "物理", ""}
            if similar:
                topics.update(seed["tags"].split(" / ")[1:])
            results, hashes = [], set()
            for key in scores:
                row = conn.execute("""SELECT i.*,d.name source FROM items i JOIN documents d ON d.id=i.document
                    WHERE i.id=? AND i.library=?""", (key, library)).fetchone()
                if not row:
                    continue
                common = topics.intersection(row["tags"].split(" / "))
                if common:
                    scores[key] += 0.012
                    matches[key].append("共同标签 · " + sorted(common)[0])
                if query and query_hash == row["hash"]:
                    scores[key] += 0.03 if features else 1
                    matches[key].insert(0, "题干相同" if row["visual"] else "原题")
                results.append(dict(row, matched=matches[key]))
            selected = []
            for item in sorted(results, key=lambda item: scores[item["id"]], reverse=True):
                identity = (item["hash"],item["visual"])
                if identity not in hashes:
                    item["figures"] = figures.metadata(conn,item["id"])
                    selected.append(item)
                    hashes.add(identity)
                if len(selected) >= min(50, max(1, limit)):
                    break
            return {"items": selected, "mode": mode, "visualSearch":bool(features)}

    def prepare_model(self):
        if not self.model_job.acquire(blocking=False):
            return
        def work():
            try:
                self.embedding.prepare()
                with self.connect() as conn:
                    records = [dict(row) for row in conn.execute("SELECT i.* FROM items i LEFT JOIN vectors v ON v.item=i.id WHERE (i.body!='' OR i.caption!='') AND (v.item IS NULL OR v.provider != ?)", (MODEL,))]
                self.index_job = True
                for row in records:
                    vector = self.vector_for(row)
                    if not vector:
                        continue
                    with self.connect() as conn:
                        current = conn.execute("SELECT updated FROM items WHERE id=?", (row["id"],)).fetchone()
                        if current and current[0] == row["updated"]:
                            conn.execute("INSERT OR REPLACE INTO vectors VALUES(?,?,?)", (row["id"], MODEL, vector))
                if self.embedding.state != "error":
                    self.embedding.message = "本地语义检索已就绪。"
            except Exception:
                if self.embedding.state != "error":
                    self.embedding.state = "error"
                    self.embedding.message = "语义索引更新中断，已保留原资料，请重新补齐。"
            finally:
                self.index_job = False
                self.model_job.release()
        threading.Thread(target=work,daemon=True,name="model-preparation").start()

    def status(self):
        return {**self.embedding.status(), "reindexing": self.index_job,
                "rapid": rapid_available(), "vision": vision_available(), "ocr": ocr_available() or self.ocr.ready(), "advanced_ocr": self.ocr.info(), "free_bytes": shutil.disk_usage(self.root).free}
