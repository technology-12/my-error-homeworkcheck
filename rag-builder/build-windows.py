"""Build a standalone Windows desktop executable in a separate staging folder."""
import importlib.metadata as metadata
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

root = Path(__file__).resolve().parent
dest = Path(sys.argv[1]).resolve()
dest.mkdir(parents=True, exist_ok=True)
with tempfile.TemporaryDirectory() as temp:
    licenses = Path(temp) / "licenses"
    licenses.mkdir()
    shutil.copyfile(Path(sys.base_prefix) / "LICENSE.txt", licenses / "Python.txt")
    for name in ("Pillow","pypdfium2","openpyxl","et_xmlfile","python-docx","lxml","typing_extensions","onnxruntime","tokenizers","numpy"):
        dist = metadata.distribution(name)
        for file in dist.files:
            if "license" in file.name.lower() or "copying" in file.name.lower():
                shutil.copyfile(dist.locate_file(file), licenses / (name+"-"+file.name))
    subprocess.run([sys.executable, "-m", "PyInstaller", "--noconfirm", "--onefile", "--windowed",
        "--name", "Zhiku", "--log-level", "WARN", "--specpath", temp, "--workpath", temp,
        "--distpath", str(dest), "--paths", str(root), "--add-data", f"{root/'web'};web",
        "--add-data", f"{root/'windows_ocr.ps1'};.", "--add-data", f"{root/'curriculum.json'};.",
        "--add-data", f"{root/'ocr_engine.py'};.", "--add-data", f"{licenses};licenses",
        "--hidden-import", "onnxruntime", "--hidden-import", "tokenizers",
        "--collect-binaries", "onnxruntime", "--collect-all", "pypdfium2_raw", "--collect-data", "docx",
        "--exclude-module", "paddleocr", "--exclude-module", "scipy", "--exclude-module", "matplotlib",
        "--exclude-module", "pandas", "--exclude-module", "pytest", str(root/"server.py")],check=True,cwd=root)
