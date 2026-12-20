"""Ordered phone scans. Preserve full pages, enhance only the OCR copy."""
import io
import json
import tempfile
import threading
from pathlib import Path

from PIL import Image, ImageChops, ImageFilter, ImageOps, ImageStat

scan_lock = threading.Lock()
pdf_lock = threading.RLock()


def enhance(image):
    gray = image.convert("L")
    gray.thumbnail((2600, 2600))
    small = gray.copy()
    small.thumbnail((480, 480))
    # Crop only a clearly distinct light sheet on a dark surround.
    mask = small.point(lambda p: 255 if p > 155 else 0).filter(ImageFilter.MedianFilter(5))
    box = mask.getbbox()
    if box:
        left, top, right, bottom = box
        if (right-left) > small.width*.65 and (bottom-top) > small.height*.65:
            sx, sy = gray.width / small.width, gray.height / small.height
            gray = gray.crop((max(0, int(left*sx)-28), max(0, int(top*sy)-28),
                              min(gray.width, int(right*sx)+28), min(gray.height, int(bottom*sy)+28)))
    background = gray.copy()
    background.thumbnail((240, 240))
    background = background.filter(ImageFilter.MaxFilter(9)).filter(ImageFilter.GaussianBlur(4))
    flat = ImageChops.add(gray, ImageOps.invert(background.resize(gray.size, Image.Resampling.BILINEAR)))
    if ImageStat.Stat(flat).stddev[0] < 4:
        return gray.convert("RGB")
    sample = flat.copy()
    sample.thumbnail((700, 700))
    ink = sample.point(lambda p: 255 if p < 165 else 0)

    def alignment(angle):
        rotated = ink.rotate(angle)
        projection = list(rotated.resize((1, ink.height), Image.Resampling.BOX).getdata())
        return sum((b-a)**2 for a, b in zip(projection, projection[1:]))

    baseline = alignment(0)
    score, angle = max((alignment(step/2), step/2) for step in range(-10, 11))
    if angle and score > max(200, baseline * 1.25):
        flat = flat.rotate(angle, Image.Resampling.BICUBIC, expand=True, fillcolor=255)
    return flat.convert("RGB")


def upload_scan(catalog, library, name, stream, size, auto):
    catalog.get_library(library)
    header = stream.readline(min(size, 8192))
    if not header.endswith(b"\n"):
        raise ValueError("扫描清单不完整。")
    pages = json.loads(header)
    if not isinstance(pages, list) or not 1 <= len(pages) <= 50:
        raise ValueError("一次可合并 1 至 50 页。")
    remaining = size - len(header)
    answers = []
    for n, page in enumerate(pages, 1):
        if (not isinstance(page, dict) or type(page.get("size")) is not int
                or not 0 < page["size"] <= 25*1024**2 or type(page.get("turn")) is not int or page["turn"] not in (0, 1, 2, 3)):
            raise ValueError(f"请检查第 {n} 页，单张照片上限 25 MB。")
        remaining -= page["size"]
        if page.get("answer"):
            answers.append(str(n))
    if remaining:
        raise ValueError("扫描文件长度不匹配。")
    if not scan_lock.acquire(blocking=False):
        raise ValueError("另一份扫描正在合并，请稍后重试。")
    try:
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "scan.pdf"
            for n, page in enumerate(pages, 1):
                raw = stream.read(page["size"])
                if len(raw) != page["size"]:
                    raise ValueError("照片上传中断，请重试。")
                try:
                    with Image.open(io.BytesIO(raw)) as source:
                        if source.width * source.height > 50000000:
                            raise ValueError(f"第 {n} 页像素过高，请缩小照片。")
                        source.draft("RGB", (2600, 2600))
                        image = ImageOps.exif_transpose(source)
                        image.thumbnail((3000, 3000))
                        image = image.convert("RGB").rotate(-90*page["turn"], expand=True)
                        image.save(path, "PDF", append=n > 1, quality=92, resolution=150,
                                   title="Family scan", keywords="answers=" + ",".join(answers),
                                   creationDate=None, modDate=None)
                except (Image.DecompressionBombError, OSError) as exc:
                    raise ValueError(f"第 {n} 页读取失败，请转换成 JPG 或 PNG。") from exc
            with path.open("rb") as file:
                return catalog.upload(library, name[:170] + ".pdf", file, path.stat().st_size, auto)
    finally:
        scan_lock.release()


def preview(path, number):
    import pypdfium2 as pdfium
    if path.suffix.lower() != ".pdf":
        raise ValueError("请选择 PDF 资料。")
    with pdf_lock, pdfium.PdfDocument(str(path)) as doc:
        if not 1 <= number <= len(doc):
            raise ValueError("找不到这一页。")
        page = doc[number-1]
        bitmap = page.render(scale=min(2, 1800/max(page.get_size())))
        try:
            output = io.BytesIO()
            bitmap.to_pil().convert("RGB").save(output, "JPEG", quality=88)
            return output.getvalue()
        finally:
            bitmap.close()
            page.close()
