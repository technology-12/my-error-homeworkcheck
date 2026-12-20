from __future__ import annotations

import hashlib
import json
import re
import shutil
import tempfile
import time
import zipfile
from pathlib import Path

import figures
from catalog import LIMIT, MODES, uid
from parsers import SUPPORTED, normalize

FORMAT = "family-rag/1"
ARCHIVE_LIMIT = 2 * 1024 * 1024 * 1024


def export_library(catalog, library, document=""):
    # Export a consistent snapshot without copying mutable runtime database files.
    meta = catalog.get_library(library)
    temp = tempfile.NamedTemporaryFile(prefix="rag-backup-", suffix=".zip", delete=False)
    temp.close()
    path = Path(temp.name)
    try:
        with catalog.job, catalog.connect() as conn, zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as archive:
            conn.execute("BEGIN")
            documents = [dict(row) for row in conn.execute(
                "SELECT * FROM documents WHERE library=? AND (?='' OR id=?) ORDER BY created", (library,document,document))]
            items = conn.execute("SELECT * FROM items WHERE library=? AND (?='' OR document=?)", (library,document,document))
            for doc in documents:
                archive.write(catalog.files / doc["storage"], "originals/" + doc["storage"])
            stored = set()
            for pic in conn.execute("""SELECT f.sha,f.photo FROM figures f JOIN items i ON i.id=f.item
                                        WHERE i.library=? AND (?='' OR i.document=?)""", (library,document,document)):
                if pic["sha"] not in stored:
                    archive.writestr("figures/"+pic["sha"]+".jpg",pic["photo"])
                    stored.add(pic["sha"])
            manifest = {"format": FORMAT, "name": meta["name"], "mode": meta["mode"], "created": time.time(),
                        "documents": documents, "index": "rebuild-on-import"}
            archive.writestr("manifest.json", json.dumps(manifest, ensure_ascii=False, indent=2))
            with archive.open("questions.jsonl", "w") as stream:
                for item in items:
                    entry = dict(item, figures=figures.metadata(conn,item["id"]))
                    stream.write((json.dumps(entry, ensure_ascii=False) + "\n").encode())
        return path
    except Exception:
        path.unlink(missing_ok=True)
        raise


def restore_library(catalog, path):
    created_files = []
    with zipfile.ZipFile(path) as archive:
        infos = archive.infolist()
        names = [entry.filename for entry in infos]
        if len(names) != len(set(names)) or sum(entry.file_size for entry in infos) > ARCHIVE_LIMIT:
            raise ValueError("备份过大或包含重复文件。")
        if "manifest.json" not in names or "questions.jsonl" not in names:
            raise ValueError("这不是家庭知识库备份。")
        if archive.getinfo("manifest.json").file_size > 20 * 1024 * 1024 or archive.getinfo("questions.jsonl").file_size > 200 * 1024 * 1024:
            raise ValueError("备份目录数据超出限制。")
        manifest = json.loads(archive.read("manifest.json"))
        if manifest.get("format") != FORMAT or not isinstance(manifest.get("documents"), list):
            raise ValueError("不支持该备份版本。")
        name = normalize(manifest.get("name"))[:72] + "（恢复）"
        mode = manifest.get("mode")
        if mode not in MODES:
            raise ValueError("备份的构建模式无效。")
        library = uid()
        docs = {}
        try:
            with catalog.job, catalog.connect() as conn:
                conn.execute("INSERT INTO libraries VALUES(?,?,?,?)", (library,name,mode,time.time()))
                for entry in manifest["documents"]:
                    old = entry["id"]
                    storage = entry["storage"]
                    suffix = Path(storage).suffix.lower()
                    if (not isinstance(old,str) or old in docs or not re.fullmatch(r"[0-9a-f]{32}",old) or
                        not re.fullmatch(r"[0-9a-f]{32}\.[a-z0-9]+",storage) or suffix not in SUPPORTED):
                        raise ValueError("备份资料路径无效。")
                    info = archive.getinfo("originals/" + storage)
                    if info.file_size > LIMIT:
                        raise ValueError("备份单份资料超过限制。")
                    key = uid()
                    target = catalog.files / (key+suffix)
                    sha = hashlib.sha256()
                    created_files.append(target)
                    with archive.open(info) as source, target.open("wb") as output:
                        while block := source.read(1024*1024):
                            sha.update(block)
                            output.write(block)
                    if sha.hexdigest() != entry["sha"]:
                        raise ValueError("备份资料校验失败。")
                    status = entry.get("status")
                    status = status if status in ("pending","ready","review","paused","error") else "paused"
                    page = max(0,min(1_000_000,int(entry.get("page",0))))
                    conn.execute("INSERT INTO documents VALUES(?,?,?,?,?,?,?,?,?,?)", (key,library,
                        Path(str(entry["name"]).replace("\\","/")).name[:200],target.name,sha.hexdigest(),info.file_size,status,page,
                        str(entry.get("error",""))[:240],time.time()))
                    docs[old] = {"id":key,"library":library}
                restored_size = 0
                with archive.open("questions.jsonl") as stream:
                    for line in stream:
                        if not line.strip():
                            continue
                        item = json.loads(line)
                        if item.get("document") not in docs:
                            raise ValueError("备份内容引用了不存在的资料。")
                        refs = item.pop("figures", [])
                        if not isinstance(refs, list) or len(refs) > figures.MAX_FIGURES:
                            raise ValueError("配图列表无效。")
                        item.pop("pending", None)
                        if "visual" in item:
                            item["pending"] = str(item["visual"]).startswith("?")
                        item["figures"] = []
                        for ref in refs:
                            if not isinstance(ref,dict) or not re.fullmatch("[a-f0-9]{64}", str(ref.get("sha",""))):
                                raise ValueError("配图索引无效。")
                            image_info = archive.getinfo("figures/"+ref["sha"]+".jpg")
                            restored_size += image_info.file_size
                            if image_info.file_size > 5*1024**2 or restored_size > ARCHIVE_LIMIT:
                                raise ValueError("配图超出恢复容量。")
                            pic = figures.unpack(archive.read(image_info),ref["page"],ref.get("bounds"))
                            if pic["sha"] != ref["sha"]:
                                raise ValueError("配图校验失败。")
                            item["figures"].append(pic)
                        catalog.insert_item(conn, docs[item["document"]], item,
                                            max(1,min(1_000_000,int(item["page"]))), vector=None)
            # Keywords are already available; dense model indices can be built separately.
            if catalog.embedding.ready():
                catalog.prepare_model()
            return catalog.get_library(library)
        except Exception:
            for item in created_files:
                item.unlink(missing_ok=True)
            raise


def snapshot(catalog, library, reason, document=""):
    folder = catalog.root / "history"
    folder.mkdir(exist_ok=True)
    key = uid()
    if reason == "整理前":
        key = hashlib.sha256((library+time.strftime("%Y%m%d")).encode()).hexdigest()[:32]
    path = folder / (key + ".zip")
    with catalog.job:
        if path.exists():
            return
        archive = export_library(catalog, library, document)
        partial = path.with_suffix(".part")
        try:
            with zipfile.ZipFile(archive, "a") as z:
                z.comment = reason.encode()
                if (sum(e.file_size for e in z.infolist()) > ARCHIVE_LIMIT or
                        z.getinfo("questions.jsonl").file_size > 200*1024**2 or
                        z.getinfo("manifest.json").file_size > 20*1024**2):
                    raise ValueError("自动备份超过恢复容量，请分库后再操作。")
            shutil.copyfile(archive, partial)
            partial.replace(path)
        finally:
            archive.unlink(missing_ok=True)
            partial.unlink(missing_ok=True)


def history_path(catalog, key):
    if not re.fullmatch(r"[0-9a-f]{32}", key):
        raise ValueError("无效的备份编号。")
    path = catalog.root / "history" / (key+".zip")
    if not path.is_file():
        raise ValueError("此备份已不存在。")
    return path


def history(catalog):
    result = []
    for path in (catalog.root / "history").glob("*.zip"):
        if not re.fullmatch(r"[0-9a-f]{32}", path.stem):
            continue
        try:
            with zipfile.ZipFile(path) as z:
                meta = json.loads(z.read("manifest.json"))
                docs = meta["documents"]
                reason = z.comment.decode()
                title = docs[0]["name"] if reason=="资料回收" and docs else meta["name"]
                result.append({"id":path.stem,"name":title,"reason":reason,
                               "created":meta["created"],"size":path.stat().st_size})
        except (OSError, KeyError, ValueError, zipfile.BadZipFile):
            continue
    return sorted(result, key=lambda item:item["created"], reverse=True)
