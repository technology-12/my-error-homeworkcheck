from __future__ import annotations

import json
import os
import re
import subprocess
import sys
import tempfile
import threading
from pathlib import Path

ROOT = Path(__file__).resolve().parent


def separate_questions(text):
    """Recover sequential markers flattened onto one line by the layout model."""
    lines = []
    for line in text.splitlines():
        marker = re.match(r"^\s*(\d{1,3})[.．、](?!\d)", line)
        if marker:
            number = int(marker.group(1)) + 1
            while number <= 999:
                following = re.search(r"[ \t]+(?=" + str(number) + r"[.．、]\s*[\u3400-\u9fffA-Za-z])", line)
                if not following:
                    break
                lines.append(line[:following.start()])
                line = line[following.end():]
                number += 1
        lines.append(line)
    return "\n".join(lines)


class AdvancedOCR:
    def __init__(self, root):
        self.root = Path(root) / "advanced-ocr"
        self.python = self.root / "env" / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
        self.marker = self.root / "ready"
        self.lock = threading.Lock()
        self.state = "idle"
        self.message = ""

    def ready(self):
        return self.marker.is_file() and self.python.is_file()

    def info(self):
        return {"ready":self.ready(), "state":self.state, "message":self.message}

    def run(self, args, timeout):
        env = os.environ.copy()
        # Fetch model files directly from the official host without probing unrelated mirrors.
        env.setdefault("PADDLE_PDX_MODEL_SOURCE", "bos")
        env.setdefault("PADDLE_PDX_DISABLE_MODEL_SOURCE_CHECK", "True")
        env["PADDLE_PDX_CACHE_HOME"] = str(self.root / "model-cache")
        if os.name == "nt":
            env["USERPROFILE"] = str(self.root)
        env["HF_HOME"] = str(self.root / "hf-cache")
        env["PYTHONUTF8"] = "1"
        return subprocess.run(args, env=env, capture_output=True, encoding="utf-8", errors="replace",
                              timeout=timeout, check=True, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))

    def prepare(self):
        if self.ready() or not self.lock.acquire(blocking=False):
            return
        self.state, self.message = "preparing", "正在准备公式与版面识别引擎。"
        def work():
            try:
                self.root.mkdir(parents=True, exist_ok=True)
                if not self.python.is_file():
                    origin = ["py", "-3.12"] if getattr(sys, "frozen", False) else [sys.executable]
                    if os.name == "nt":
                        try:
                            self.run(["py","-3.12","-c","import sys"],10)
                            origin = ["py","-3.12"]
                        except (OSError,subprocess.SubprocessError):
                            pass
                    self.run([*origin,"-m","venv",str(self.root/"env")],180)
                self.message = "正在安装 PaddleOCR 与 CPU 推理组件。"
                self.run([str(self.python),"-m","pip","install","--disable-pip-version-check",
                          "paddlepaddle>=3.0","paddleocr[doc-parser]>=3.0","truststore"],1800)
                self.message = "正在准备识别模型，首次运行需要下载。"
                from PIL import Image, ImageDraw
                with tempfile.TemporaryDirectory(prefix="rag-advanced-") as tmp:
                    file = Path(tmp) / "preview.png"
                    canvas = Image.new("RGB",(640,300),"white")
                    ImageDraw.Draw(canvas).text((30,60),"1. Formula: x + 2 = 3",fill="black")
                    canvas.save(file)
                    self.invoke(file,900)
                self.marker.write_text("prepared",encoding="utf-8")
                self.state,self.message = "ready","精细识别已准备，新上传的图片可使用。"
            except Exception:
                self.state,self.message = "error","精细识别准备未完成，请检查网络及 Python 3.12 环境；仍可使用系统 OCR。"
            finally:
                self.lock.release()
        threading.Thread(target=work, daemon=True, name="ocr-preparation").start()

    def invoke(self, file, timeout=300):
        result = self.run([str(self.python),str(ROOT/"ocr_engine.py"),str(file)],timeout)
        for line in reversed(result.stdout.splitlines()):
            if line.startswith("RAG_RESULT:"):
                value=json.loads(line[len("RAG_RESULT:"):])
                text=value.get("text","")
                if text.strip():
                    return separate_questions(text)
        raise ValueError("未返回识别文字。")

    def recognize(self, image, fallback):
        if self.ready():
            try:
                with tempfile.TemporaryDirectory(prefix="rag-advanced-page-") as tmp:
                    file=Path(tmp)/"page.png"
                    picture=image.convert("RGB")
                    picture.thumbnail((3200,3200))
                    picture.save(file)
                    result=self.invoke(file)
                return result,"精细版面及公式识别结果，请对照原图核对。"
            except Exception:
                text,warning=fallback(image)
                return text,"精细识别未完成，已回退。"+warning
        return fallback(image)


if __name__ == "__main__":
    if os.name == "nt":
        try:
            import truststore
            truststore.inject_into_ssl()
        except ImportError:
            pass
    from paddleocr import PPStructureV3
    pipeline=PPStructureV3(device="cpu",enable_mkldnn=False,use_doc_orientation_classify=False,
        use_doc_unwarping=False,use_formula_recognition=True,use_table_recognition=True)
    result=[part.markdown.get("markdown_texts","") for part in pipeline.predict(input=sys.argv[1])]
    print("RAG_RESULT:"+json.dumps({"text":"\n".join(result)},ensure_ascii=False),flush=True)
