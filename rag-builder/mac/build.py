"""Build from the repo root with the verified Python framework, wheels and BGE under .runtime/zk."""
from pathlib import Path
import os, plistlib, shutil, subprocess, sys, tempfile, hashlib, json
from concurrent.futures import ThreadPoolExecutor
base = Path(__file__).resolve().parents[1]
repo = base.parent
cache = repo / '.runtime/zk'
framework = cache / 'expanded/Python_Framework.pkg/Payload/Versions/3.12'
release = repo / 'team-release/知库-v1.1'
release.mkdir(parents=True, exist_ok=True)

def run(*args):
    subprocess.run(args,check=True)

def sign(path):
    run('codesign','--force','--sign','-',path)

def runtime(arch):
    dest=cache/('portable-'+arch)
    if (dest/'complete').exists():
        return dest
    lib=dest/'lib/python3.12'
    ignore=shutil.ignore_patterns('__pycache__','*.pyc','test','tests','idlelib','ensurepip','tkinter','turtledemo','_test*','_tkinter*','_curses*','config-3.12-*','_ctypes_test*')
    shutil.copytree(framework/'lib/python3.12',lib,ignore=ignore,dirs_exist_ok=True)
    shutil.copytree(cache/('deps-'+arch),lib/'site-packages',ignore=ignore,dirs_exist_ok=True)
    (dest/'bin').mkdir(exist_ok=True)
    for name in ('Python','bin/python3.12','lib/libcrypto.3.dylib','lib/libssl.3.dylib'):
        source = "Resources/Python.app/Contents/MacOS/Python" if name == "bin/python3.12" else name
        shutil.copyfile(framework/source,dest/name)
    old='/Library/Frameworks/Python.framework/Versions/3.12/'
    def fix(path):
        path.chmod(0o755)
        if subprocess.check_output(['lipo','-archs',path],text=True).strip().count(' '):
            run('lipo',path,'-thin',arch,'-output',path)
        deps=subprocess.check_output(['otool','-L',path],text=True)
        args=[]
        for line in deps.splitlines()[1:]:
            dep=line.strip().split(' (compatibility')[0]
            if dep.startswith(old):
                target=dest/dep[len(old):]
                assert target.exists(),dep
                rel='@loader_path/'+os.path.relpath(target,path.parent)
                args.extend(['-id',rel] if target==path else ['-change',dep,rel])
        if args:
            run('install_name_tool',*args,path)
        sign(path)
    files=[dest/'bin/python3.12',dest/'Python',*dest.rglob('*.so'),*dest.rglob('*.dylib')]
    with ThreadPoolExecutor(6) as pool:
        list(pool.map(fix,files))
    (dest/'complete').touch()
    return dest

def build(arch):
    rt=runtime(arch)
    folder=cache/arch/'知库'
    app=folder/'知库.app'
    res=app/'Contents/Resources'
    mac=app/'Contents/MacOS'
    mac.mkdir(exist_ok=True,parents=True)
    res.mkdir(exist_ok=True,parents=True)
    shutil.copytree(rt,res/'runtime',dirs_exist_ok=True)
    for name in ['backup.py','catalog.py','curriculum.json','embeddings.py','figures.py','figure_ai.py','ocr_engine.py','parsers.py','scans.py','server.py']:
        shutil.copyfile(base/name,res/name)
    shutil.copyfile(base/'mac/service.py',res/'service.py')
    shutil.copytree(base/'web',res/'web',dirs_exist_ok=True)
    for entry in json.loads((cache/'meta.json').read_text())['siblings']:
        name=entry['rfilename']
        if name not in ('onnx/model.onnx','onnx/model.onnx_data','tokenizer.json'): continue
        data=(cache/'model'/name).read_bytes()
        if 'lfs' in entry: assert hashlib.sha256(data).hexdigest()==entry['lfs']['sha256']
        else: assert hashlib.sha1(b'blob %d\0'%len(data)+data).hexdigest()==entry['blobId']
    shutil.copytree(cache/'model',res/'model',dirs_exist_ok=True)
    shutil.copyfile(cache/'BGE-LICENSE',res/'model/LICENSE.txt')
    (res/'model/ready').write_text('bge-small-zh-v1.5-onnx')
    src=(repo/'desktop/mac.m').read_text()
    for a,b in [('jieti','zhiku'),('解题有方','知库'),('8765','8766'),('请先退出知库或旧版错题本','请先退出占用端口的程序'),('错题本','知识库'),('[bundle URLForAuxiliaryExecutable:@"node"]','[bundle.resourceURL URLByAppendingPathComponent:@"runtime/bin/python3.12"]'),('ofType:@"js"','ofType:@"py"'),('@[script,','@[@"-I",@"-B",script,'),('case 20:', 'case 24: message = @"无法读写知库数据目录，请检查磁盘空间和权限。"; break;\n                case 20:')]:
        src=src.replace(a,b)
    launcher=cache/arch/'launcher.m'
    launcher.write_text(src)
    for source,target,fw in [(launcher,'Zhiku','Cocoa'),(base/'mac/vision.m','ZhikuVision','Vision')]:
        run('clang','-fobjc-arc','-framework','Foundation','-framework',fw,'-arch',arch,'-mmacosx-version-min=14.0',source,'-o',mac/target)
        sign(mac/target)
    info=dict(CFBundleName='知库',CFBundleExecutable='Zhiku',CFBundleIdentifier='local.zhiku.team',CFBundlePackageType='APPL',CFBundleVersion='1',CFBundleShortVersionString='1.1',LSMinimumSystemVersion='14.0',NSLocalNetworkUsageDescription='用于同一家庭网络的手机扫码配对和上传资料。')
    (app/'Contents/Info.plist').write_bytes(plistlib.dumps(info))
    shutil.copyfile(base/'mac/使用说明.txt',folder/'使用说明.txt')
    sign(app)
    run('codesign','--verify','--deep','--strict',app)
    if '--zip' in sys.argv:
        label='苹果芯片-M系列' if arch=='arm64' else 'Intel芯片'
        run('ditto','-c','-k','--keepParent','--norsrc',folder,release/f'知库-v1.1-Mac-{label}.zip')
if __name__=='__main__':
    build(sys.argv[1])
