"""Run from the repository root after compiling both native launchers."""
from pathlib import Path
import hashlib, os, plistlib, shutil, subprocess, tarfile, zipfile, sys
os.umask(0o077)
cache=Path('.runtime')
out=Path('team-release')
out.mkdir(exist_ok=True)
sums={line.split()[1]:line.split()[0] for line in (cache/'latest').read_text().splitlines() if line.strip()}
version='node-v22.24.0'
for arch in sys.argv[1:]:
    win=arch=='win-x64'
    archive=cache/(version+'-'+arch+('.zip' if win else '.tar.gz'))
    assert hashlib.sha256(archive.read_bytes()).hexdigest()==sums[archive.name]
    root=out/arch/'解题有方'
    app=root/'解题有方.app'
    res=root if win else app/'Contents/Resources'
    binaries=root/'runtime' if win else app/'Contents/MacOS'
    binaries.mkdir(parents=True,exist_ok=True)
    (res/'output').mkdir(parents=True,exist_ok=True)
    for name in 'app.js deepseek.js extras.js highschool-science.js highschool.js household.js index.html learning-path.js model.js qr.js server.js style.css'.split():
        shutil.copyfile(Path('output')/name,res/'output'/name)
    shutil.copyfile('desktop/service.js',res/'service.js')
    shutil.copyfile('key.md',res/'key.md')
    if win:
        with zipfile.ZipFile(archive) as z:
            for name in ['node.exe','LICENSE']:
                (binaries/name).write_bytes(z.read(version+'-'+arch+'/'+name))
        shutil.copyfile(cache/'launcher.exe',root/'解题有方.exe')
    else:
        with tarfile.open(archive) as t:
            for name,dest in [('bin/node',binaries/'node'),('LICENSE',res/'Node-LICENSE.txt')]:
                dest.write_bytes(t.extractfile(version+'-'+arch+'/'+name).read())
        (binaries/'node').chmod(0o755)
        subprocess.run(["codesign","--force","--sign","-",str(binaries/"node")],check=True)
        shutil.copy(cache/'launcher',binaries/'Jieti')
        info=dict(CFBundleName='解题有方',CFBundleExecutable='Jieti',CFBundleIdentifier='local.jieti.team',
                  CFBundlePackageType='APPL',CFBundleVersion='2',CFBundleShortVersionString='1.1',LSMinimumSystemVersion='13.0')
        (app/'Contents/Info.plist').write_bytes(plistlib.dumps(info))
        subprocess.run(['codesign','--force','--sign','-',str(app)],check=True)
        subprocess.run(['codesign','--verify','--deep','--strict',str(app)],check=True)
    launch='双击「解题有方.exe」，在服务窗口点「确定」退出。' if win else '双击「解题有方.app」，重复打开可回到错题本。可最小化窗口，关闭窗口或按 Command+Q 会退出服务。'
    (root/'使用说明.txt').write_text('解题有方 1.1 · 团队内部版\n请先完整解压。'+launch+'''
无需安装 Node.js。使用时保留服务窗口。若未自动打开，请访问 http://127.0.0.1:8765/ 。
端口冲突时请先退出知库或旧版错题本。固定使用同一浏览器和地址，换机前请导出备份。
压缩包包含可读取的共享密钥，仅限团队内部保管。AI 会将相关题目、照片或学习资料发送给 DeepSeek，请先去除个人信息。调用费用由密钥账户承担。
本版本未取得发行商认证，如系统拦截，请联系团队管理员核对来源与校验值。
''',encoding='utf-8-sig')
    target=out/('解题有方-'+arch+'.zip')
    with zipfile.ZipFile(target,'w',zipfile.ZIP_DEFLATED,compresslevel=5) as z:
        for p in root.rglob('*'):
            if p.is_file() and p.name!='.DS_Store':z.write(p,p.relative_to(root.parent))
    with zipfile.ZipFile(target) as z:assert z.testzip() is None
    print(target,target.stat().st_size,flush=True)
