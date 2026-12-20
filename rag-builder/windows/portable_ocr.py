"""Offline OCR bundled with the Windows portable edition."""
import re
import threading

_lock = threading.Lock()
_engine = None

def read(image):
    global _engine
    with _lock:
        if _engine is None:
            from rapidocr_onnxruntime import RapidOCR
            _engine = RapidOCR(intra_op_num_threads=3, inter_op_num_threads=1)
        rows, _ = _engine(image.convert("RGB"))
    lines = [row[1].strip() for row in (rows or []) if row[1].strip()]
    text = re.sub(r"(?<=[一-鿿]) +(?=[一-鿿])", "", "\n".join(lines))
    return re.sub(r"(?m)^(\d{1,3})[．、](?!\d)", r"\1. ", text)
