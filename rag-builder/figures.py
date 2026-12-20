"""Local question illustrations. Store crops separately from the immutable source."""
import hashlib
import io
import json
import re

from PIL import Image, ImageOps, ImageChops, ImageFilter

REFERENCE = re.compile(r"如图|见图|下图|图中|图示|[左右附]图|看图|据图|由图|图所示|电路图|装置图|示意图|坐标图|函数图[象像]|系谱图|图\s*[0-9甲乙丙丁]")
MAX_FIGURES = 12


def install(conn):
    conn.execute("""CREATE TABLE IF NOT EXISTS figures(
        item TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
        slot INTEGER NOT NULL, page INTEGER NOT NULL, bounds TEXT NOT NULL,
        sha TEXT NOT NULL, feature BLOB NOT NULL, photo BLOB NOT NULL, PRIMARY KEY(item,slot))""")
    columns = {r["name"] for r in conn.execute("PRAGMA table_info(items)")}
    if "visual" not in columns:
        conn.execute("ALTER TABLE items ADD COLUMN visual TEXT NOT NULL DEFAULT ''")
        conn.execute("ALTER TABLE items ADD COLUMN caption TEXT NOT NULL DEFAULT ''")
        # Unresolved references must not collapse into the same text-only result.
        for row in conn.execute("SELECT i.id,i.body,d.storage FROM items i JOIN documents d ON d.id=i.document"):
            if REFERENCE.search(row["body"]) or row["storage"].endswith((".jpg",".jpeg",".png",".webp",".heif",".heic",".tif",".tiff",".bmp")):
                conn.execute("UPDATE items SET visual='?'||id WHERE id=?", (row["id"],))


def decode(raw):
    if not raw or len(raw) > 25 * 1024**2:
        raise ValueError("图片为空或超过 25 MB。")
    try:
        with Image.open(io.BytesIO(raw)) as im:
            if im.width * im.height > 50_000_000:
                raise ValueError("图片像素过高，请裁小后重试。")
            return ImageOps.exif_transpose(im).convert("RGB")
    except (OSError, Image.DecompressionBombError) as exc:
        raise ValueError("配图无法读取，请换用 JPG 或 PNG。") from exc


def feature(image):
    """Two binary grids describe stroke locations and their neighbourhood."""
    grey = image.convert("L")
    grey.thumbnail((900, 900))
    contrast = ImageChops.subtract(grey.filter(ImageFilter.GaussianBlur(5)), grey)
    ink = contrast.point(lambda x: 255 if x > 23 else 0)
    bbox = ink.getbbox()
    if not bbox:
        return b""
    grid = ink.crop(bbox).resize((32, 32), Image.Resampling.BOX)
    grid = grid.point(lambda x: 255 if x >= 28 else 0)
    if not grid.getbbox():
        return b""
    return b"".join(layer.convert("1").tobytes() for layer in (grid, grid.filter(ImageFilter.MaxFilter(3))))


def similarity(a, b):
    if not a or not b:
        return 0
    x, y = int.from_bytes(a, "big"), int.from_bytes(b, "big")
    common = (x & y).bit_count()
    return 2 * common / max(1, x.bit_count() + y.bit_count())


def make(image, page, bounds=None):
    image = image.convert("RGB")
    image.thumbnail((1600, 1600))
    buf = io.BytesIO()
    image.save(buf, "JPEG", quality=91)
    return unpack(buf.getvalue(), page, bounds)


def unpack(raw, page, bounds=None):
    if type(page) is not int or not 1 <= page <= 1000000:
        raise ValueError("配图页码无效。")
    if bounds is not None and (not isinstance(bounds, list) or len(bounds) != 4 or
            not all(type(n) is int and 0 <= n <= 10000 for n in bounds) or
            bounds[0] >= bounds[2] or bounds[1] >= bounds[3]):
        raise ValueError("请检查配图范围。")
    if len(raw) > 5 * 1024**2 or not raw.startswith(b"\xff\xd8"):
        raise ValueError("配图格式或大小不正确。")
    image = decode(raw)
    return dict(page=page, bounds=bounds, sha=hashlib.sha256(raw).hexdigest(), photo=raw, feature=feature(image))


def attach_page(rows, image, page, scanned=False, regions=None):
    candidates = [r for r in rows if r["title"] not in ("试卷说明", "独立答案区")]
    if len(candidates) == 1 and (scanned or REFERENCE.search(candidates[0]["body"])):
        candidates[0]["figures"] = [make(image, page)]
        candidates[0]["pending"] = True
    elif len(candidates) > 1:
        for row in candidates:
            if scanned or REFERENCE.search(row["body"]):
                row["pending"] = True
                coords = (regions or {}).get(row["title"])
                if coords:
                    box = [round(n * image.size[i%2]/10000) for i,n in enumerate(coords)]
                    row["figures"] = [make(image.crop(box),page,coords)]


def metadata(conn, key):
    return [dict(slot=r["slot"], page=r["page"], bounds=json.loads(r["bounds"]), sha=r["sha"])
            for r in conn.execute("SELECT slot,page,bounds,sha FROM figures WHERE item=? ORDER BY slot", (key,))]


def save(conn, key, pictures, pending):
    if len(pictures) > MAX_FIGURES:
        raise ValueError("每题最多保留 12 张配图，请分题整理。")
    conn.execute("DELETE FROM figures WHERE item=?", (key,))
    for slot, pic in enumerate(pictures):
        conn.execute("INSERT INTO figures VALUES(?,?,?,?,?,?,?)",
                     (key,slot,pic["page"],json.dumps(pic["bounds"]),pic["sha"],pic["feature"],pic["photo"]))
    # Use exact bytes for duplicate detection, never an approximate visual score.
    identity = "?" + key if pending else ""
    if pictures and not pending:
        identity = hashlib.sha256("".join(sorted(p["sha"] for p in pictures)).encode()).hexdigest()
    conn.execute("UPDATE items SET visual=? WHERE id=?", (identity,key))


def current(conn, key):
    return [dict(r, bounds=json.loads(r["bounds"])) for r in
            conn.execute("SELECT * FROM figures WHERE item=? ORDER BY slot", (key,))]


def source_image(path, page):
    from parsers import IMAGES
    if path.suffix not in IMAGES:
        raise ValueError("没有可预览的照片。")
    if path.suffix in (".heic",".heif"):
        from pillow_heif import register_heif_opener
        register_heif_opener()
    with Image.open(path) as im:
        im.seek(page-1)
        if im.width*im.height>50000000:
            raise ValueError("原图过大，请补充单题照片。")
        return ImageOps.exif_transpose(im).convert("RGB")


def edit(conn, row, changes, files):
    from scans import preview
    from parsers import IMAGES
    if not isinstance(changes, list) or len(changes) > MAX_FIGURES:
        raise ValueError("请检查配图列表。")
    existing = current(conn, row["id"])
    storage = conn.execute("SELECT storage FROM documents WHERE id=?", (row["document"],)).fetchone()[0]
    path = files / storage
    source = None
    pictures = []
    for ref in changes:
        if not isinstance(ref, dict):
            raise ValueError("配图格式错误。")
        if "slot" in ref:
            slot = ref["slot"]
            if type(slot) is not int or not 0 <= slot < len(existing):
                raise ValueError("配图已变更，请刷新。")
            pictures.append(existing[slot])
        elif "data" in ref:
            import base64
            raw = base64.b64decode(ref["data"], validate=True)
            pictures.append(make(decode(raw), row["page"]))
        else:
            if source is None:
                if path.suffix == ".pdf":
                    source = decode(preview(path, row["page"]))
                elif path.suffix in IMAGES:
                    source = source_image(path,row["page"])
                else:
                    raise ValueError("请上传单独的配图。")
            bounds = ref.get("bounds")
            if not isinstance(bounds, list) or len(bounds)!=4 or not all(type(n) is int and 0<=n<=10000 for n in bounds):
                raise ValueError("配图范围无效。")
            box = [round(n * source.size[i%2] / 10000) for i,n in enumerate(bounds)]
            if box[2]-box[0] < 12 or box[3]-box[1] < 12:
                raise ValueError("选区过小，请重新框选。")
            pictures.append(make(source.crop(box), row["page"], bounds))
    return pictures
