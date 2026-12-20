"""Assemble the Windows x64 offline kit from verified embedded Python and staged wheels."""
from pathlib import Path
import base64, hashlib, json, shutil, subprocess, zipfile, tempfile, os

base=Path(__file__).resolve().parents[1]
repo=base.parent
zk=repo/'.runtime/zk'
cache=zk/'windows'
dest=repo/'team-release/知库-v1.1'
dest.mkdir(exist_ok=True, parents=True)
source=base/'windows'
target=dest/'知库-v1.1-Windows-64位.zip'
exe=cache/'Zhiku.exe'
pyzip=cache/'python.zip'
digest=json.loads((cache/'sig.json').read_text())['messageSignature']['messageDigest']['digest']
assert hashlib.sha256(pyzip.read_bytes()).digest()==base64.b64decode(digest)
os.environ.setdefault('ZIG_GLOBAL_CACHE_DIR',str(repo/'.runtime/zigcache'))
subprocess.run([repo/'.runtime/compiler/ziglang/zig','cc','-target','x86_64-windows-gnu','-Os',
                '-Wl,--subsystem,windows',source/'launcher.c','-o',exe,'-luser32','-lshell32','-lgdi32'],check=True)
with tempfile.TemporaryDirectory(dir=cache) as stage:
    root=Path(stage)/'Zhiku'
    app=root/'app'
    rt=root/'runtime'
    app.mkdir(parents=True)
    with zipfile.ZipFile(pyzip) as z: z.extractall(rt)
    ignore=shutil.ignore_patterns('*.pyc','__pycache__','Scripts','bin','tests','test')
    shutil.copytree(cache/'deps',rt/'packages',ignore=ignore)
    (rt/'python312._pth').write_bytes(b'python312.zip\r\n.\r\npackages\r\nimport site\r\n')
    for pattern in ('msvcp*.dll','concrt*.dll','vcomp*.dll','vcruntime*.dll'):
        for lib in (rt/'packages').glob(pattern):
            shutil.move(lib,rt/lib.name)
    for name in ['backup.py','catalog.py','curriculum.json','embeddings.py','figures.py','figure_ai.py','ocr_engine.py','parsers.py','scans.py','server.py','windows_ocr.ps1']:
        shutil.copyfile(base/name,app/name)
    shutil.copytree(base/'web',app/'web')
    shutil.copyfile(base/'mac/service.py',app/'service.py')
    for name in ['portable_ocr.py','selftest.py']:
        shutil.copyfile(source/name,app/name)
    shutil.copyfile(source/'sample.png',app/'sample.png')
    shutil.copyfile(exe,root/'Zhiku.exe')
    (root/'运行自检.cmd').write_bytes((source/'selftest.cmd').read_text().replace('\n','\r\n').encode('ascii'))
    shutil.copyfile(source/'使用说明.txt',root/'使用说明.txt')
    shutil.copyfile(repo/'mobile/ocr/LICENSE',root/'Apache-2.0.txt')
    (root/'OCR-NOTICE.txt').write_text('RapidOCR 1.4.4 (RapidAI/RapidOCR) and PaddleOCR PP-OCRv4 models (PaddlePaddle/PaddleOCR). Apache License 2.0. See Apache-2.0.txt.\n')
    weights={'onnx/model.onnx':'69b353bb2aa2d09ab606ddbbc35437b03c843615a6bff28216a37fee7309c2aa',
             'onnx/model.onnx_data':'e72da961b03613124aa11317470c995ca197651a9d7f6be2b0e90aad92f71df0'}
    for name,d in weights.items():
        assert hashlib.sha256((zk/'model'/name).read_bytes()).hexdigest()==d
    shutil.copytree(zk/'model',app/'model')
    shutil.copyfile(zk/'BGE-LICENSE',app/'model/LICENSE.txt')
    (app/'model/ready').write_text('bge-small-zh-v1.5-onnx')
    with zipfile.ZipFile(cache/'release.zip','w',zipfile.ZIP_DEFLATED,compresslevel=5) as z:
        for path in root.rglob('*'):
            if path.is_file() and path.name!='.DS_Store':
                z.write(path,path.relative_to(root.parent))
    with zipfile.ZipFile(cache/'release.zip') as z: assert z.testzip() is None
    (cache/'release.zip').replace(target)
print(target,target.stat().st_size)
