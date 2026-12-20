from __future__ import annotations

import importlib
import importlib.util
import os
import subprocess
import sys
import threading
import urllib.request
from pathlib import Path

MODEL = "bge-small-zh-v1.5-onnx"
MODEL_REPO = "https://huggingface.co/onnx-community/bge-small-zh-v1.5-ONNX/resolve/18e2da9/"
FILES = ("tokenizer.json", "onnx/model.onnx", "onnx/model.onnx_data")


class Embeddings:
    def __init__(self, root):
        self.path = Path(root) / "models" / MODEL
        bundled = Path(__file__).resolve().parent / "model"
        self.bundled = (bundled / "ready").is_file()
        if self.bundled:
            self.path = bundled
        self.vendor = Path(root) / "packages"
        self.lock = threading.RLock()
        self.tokenizer = self.session = None
        self.state = "idle"
        self.message = ""
        if not self.bundled and self.vendor.is_dir() and not getattr(sys, "frozen", False):
            sys.path.insert(0, str(self.vendor))

    def installed(self):
        return all((self.path / name).is_file() for name in FILES) and all(
            importlib.util.find_spec(name) is not None for name in ("onnxruntime", "tokenizers", "numpy"))

    def ready(self):
        return self.installed() and (self.path / "ready").is_file()

    def status(self):
        return {"mode": "hybrid" if self.ready() and self.state != "error" else "keyword", "state": self.state,
                "message": self.message, "model": MODEL}

    def prepare(self):
        if self.ready() and self.state != "error":
            return
        self.state, self.message = "preparing", "正在准备本地语义引擎"
        try:
            if self.bundled:
                if not self.encode("测试"):
                    raise ValueError("无法读取内置模型")
                self.state, self.message = "ready", "内置语义引擎已就绪。"
                return
            required = ["onnxruntime", "tokenizers"]
            if not all(importlib.util.find_spec(name) for name in required):
                if getattr(sys, "frozen", False):
                    raise RuntimeError("独立包缺少推理组件。")
                self.vendor.mkdir(parents=True, exist_ok=True)
                if str(self.vendor) not in sys.path:
                    sys.path.insert(0, str(self.vendor))
                subprocess.run([sys.executable, "-m", "pip", "install", "--disable-pip-version-check",
                                "--target", str(self.vendor), *required], check=True, timeout=1200,
                               capture_output=True, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
                importlib.invalidate_caches()
            self.path.mkdir(parents=True, exist_ok=True)
            for name in FILES:
                target = self.path / name
                if target.is_file():
                    continue
                target.parent.mkdir(parents=True, exist_ok=True)
                self.message = "正在下载语义模型：" + target.name
                partial = target.with_suffix(target.suffix + ".part")
                request = urllib.request.Request(MODEL_REPO + name, headers={"User-Agent": "FamilyRAG/1.0"})
                with urllib.request.urlopen(request, timeout=60) as source, partial.open("wb") as output:
                    while data := source.read(1024 * 1024):
                        output.write(data)
                partial.replace(target)
            if not self.encode("测试"):
                raise ValueError("模型未返回有效向量。")
            (self.path / "ready").write_text(MODEL, encoding="utf-8")
            self.state, self.message = "ready", "语义模型已准备，正在补齐已有资料的向量索引。"
        except Exception as exc:
            self.state, self.message = "error", "语义模型准备失败，仍可搜索关键词。请检查网络或 Python 兼容性。"
            raise

    def encode(self, text, query=False):
        if not self.installed() or (not self.ready() and self.state != "preparing"):
            return None
        import numpy as np
        with self.lock:
            if self.session is None:
                import onnxruntime as ort
                from tokenizers import Tokenizer
                tokenizer = Tokenizer.from_file(str(self.path / "tokenizer.json"))
                tokenizer.enable_truncation(max_length=512)
                opts = ort.SessionOptions()
                opts.intra_op_num_threads = max(1, min(4, (os.cpu_count() or 2) - 1))
                session = ort.InferenceSession(str(self.path / "onnx/model.onnx"), sess_options=opts,
                                               providers=["CPUExecutionProvider"])
                self.tokenizer, self.session = tokenizer, session
            prefix = "为这个句子生成表示以用于检索相关文章：" if query else ""
            encoded = self.tokenizer.encode(prefix + text[:8000])
            inputs = {"input_ids": np.array([encoded.ids], dtype=np.int64),
                      "attention_mask": np.array([encoded.attention_mask], dtype=np.int64),
                      "token_type_ids": np.array([encoded.type_ids], dtype=np.int64)}
            outputs = self.session.run(None, {spec.name: inputs[spec.name] for spec in self.session.get_inputs()})
            vector = outputs[0]
            vector = vector[0, 0] if vector.ndim == 3 else vector[0]
            vector = np.asarray(vector, dtype="<f4")
            norm = float(np.linalg.norm(vector))
            if not norm:
                return None
            return (vector / norm).astype("<f4").tobytes()

    def similarities(self, query, values):
        import numpy as np
        q = np.frombuffer(query, dtype="<f4")
        return [(key, float(np.dot(q, np.frombuffer(data, dtype="<f4"))))
                for key, data in values if len(data) == len(query)]
