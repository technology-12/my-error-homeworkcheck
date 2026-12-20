from __future__ import annotations

import argparse
import hmac
import io
import json
import mimetypes
import os
import secrets
import shutil
import socket
import subprocess
import sys
import tempfile
import threading
import time
import webbrowser
from http.cookies import SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, quote, urlsplit

DEPENDENCIES = Path(__file__).resolve().parent / ".runtime-deps"
if DEPENDENCIES.is_dir():
    sys.path.insert(0,str(DEPENDENCIES))

import figures
import figure_ai
from backup import export_library, restore_library, snapshot, history, history_path
from catalog import Catalog, LIMIT
from parsers import CURRICULUM
from scans import upload_scan, preview, enhance

ROOT = Path(__file__).resolve().parent


def addresses():
    result = set()
    try:
        for spec in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
            ip = spec[4][0]
            if not ip.startswith("127."):
                result.add(ip)
    except OSError:
        pass
    return sorted(result)


class Pairing:
    def __init__(self):
        self.lock = threading.Lock()
        self.token = ""
        self.until = 0
        self.sessions = set()

    def issue(self, library=""):
        with self.lock:
            self.library = library
            self.token = secrets.token_urlsafe(15)
            self.until = time.monotonic() + 600
            return self.token

    def join(self, code):
        with self.lock:
            if not self.token or time.monotonic() > self.until or not isinstance(code,str) or not hmac.compare_digest(code,self.token):
                raise PermissionError("配对码无效或过期，请在电脑重新生成。")
            session = secrets.token_urlsafe(24)
            self.sessions.add(session)
            return session, self.library

    def clear(self):
        with self.lock:
            self.token = ""
            self.until = 0
            self.sessions.clear()

    def valid(self, cookie):
        try:
            jar = SimpleCookie()
            jar.load(cookie or "")
            value = jar.get("rag_pair")
            with self.lock:
                return value is not None and value.value in self.sessions
        except Exception:
            return False


class HTTPServer(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True


def make_server(catalog, port=8766, host="0.0.0.0"):
    pairing = Pairing()
    lan = addresses()
    assets = {"/": "index.html", "/index.html": "index.html", "/style.css": "style.css", "/app.js": "app.js", "/qr.js": "qr.js"}

    class Handler(BaseHTTPRequestHandler):
        def setup(self):
            super().setup()
            self.connection.settimeout(60)

        def log_message(self, format, *args):
            # Access logs would expose search text and names.
            pass

        def is_local(self):
            return self.client_address[0].startswith("127.")

        def trusted(self):
            return self.is_local() or pairing.valid(self.headers.get("Cookie"))

        def correct_host(self):
            header = self.headers.get("Host", "")
            return header.rsplit(":", 1)[0] in set(lan + ["127.0.0.1", "localhost"]) and (
                ":" not in header or header.rsplit(":", 1)[-1] == str(self.server.server_port))

        def headers_common(self):
            self.send_header("Cache-Control", "no-store")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("Referrer-Policy", "no-referrer")
            self.send_header("Content-Security-Policy", "default-src 'self'; img-src 'self' blob: data:; style-src 'self'; script-src 'self'; frame-ancestors 'none'; object-src 'none'; form-action 'self'; base-uri 'none'")

        def json(self, status, value, cookie=None):
            raw = json.dumps(value, ensure_ascii=False).encode()
            self.send_response(status)
            self.headers_common()
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(raw)))
            if cookie:
                self.send_header("Set-Cookie", f"rag_pair={cookie}; HttpOnly; SameSite=Strict; Path=/")
            self.end_headers()
            self.wfile.write(raw)

        def stream_file(self, path, name=None, attach=False):
            size = path.stat().st_size
            content_type = mimetypes.guess_type(name or path.name)[0] or "application/octet-stream"
            if content_type == "text/javascript":
                content_type += "; charset=utf-8"
            elif content_type.startswith("text/"):
                content_type += "; charset=utf-8"
            self.send_response(200)
            self.headers_common()
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(size))
            if name:
                self.send_header("Content-Disposition", ("attachment" if attach else "inline") + "; filename*=UTF-8''" + quote(name))
            self.end_headers()
            with path.open("rb") as stream:
                shutil.copyfileobj(stream, self.wfile, 1024 * 1024)

        def length(self, maximum):
            try:
                size = int(self.headers.get("Content-Length", "0"))
            except ValueError:
                raise ValueError("请求长度无效。")
            if not 0 <= size <= maximum:
                raise ValueError("文件或请求超过允许大小。")
            return size

        def body(self, maximum=512 * 1024):
            if self.headers.get("Content-Type", "").split(";")[0] != "application/json":
                raise ValueError("需要 JSON 请求。")
            size = self.length(maximum)
            value = json.loads(self.rfile.read(size))
            if not isinstance(value, dict):
                raise ValueError("请求格式不正确。")
            return value

        def do_GET(self):
            self.dispatch("GET")

        def do_POST(self):
            self.dispatch("POST")

        def do_DELETE(self):
            self.dispatch("DELETE")

        def dispatch(self, method):
            try:
                if not self.correct_host():
                    return self.json(403, {"error":"请通过本机地址或配对二维码打开。"})
                url = urlsplit(self.path)
                path = url.path
                params = {key: value[-1] for key,value in parse_qs(url.query,keep_blank_values=True).items()}
                segments = path.strip("/").split("/")
                if method == "GET" and path in assets:
                    return self.stream_file(ROOT / "web" / assets[path])
                if method != "GET":
                    origin = self.headers.get("Origin")
                    if (origin and origin != "http://" + self.headers.get("Host", "")) or (not origin and not self.is_local()):
                        raise PermissionError("请从家庭知识库页面发起请求。")
                if method == "GET" and path == "/api/session":
                    return self.json(200, {"trusted":self.trusted(),"host":self.is_local()})
                if method == "POST" and path == "/api/pair":
                    session, library = pairing.join(self.body().get("token"))
                    return self.json(200, {"ok":True, "library":library}, session)
                if not self.trusted():
                    raise PermissionError("请先在电脑生成配对二维码。")
                if self.is_local() and segments[:2] == ["api","history"]:
                    with catalog.job:
                        if len(segments)==2 and method=="GET":
                            return self.json(200, history(catalog))
                        if len(segments)==3:
                            archive = history_path(catalog,segments[2])
                            if method=="POST":
                                return self.json(201, restore_library(catalog,archive))
                            if method=="DELETE":
                                archive.unlink()
                                return self.json(200, {"ok":True})
                if method == "GET" and path == "/api/curriculum":
                    return self.json(200, CURRICULUM)
                if method == "GET" and path == "/api/libraries":
                    engine = catalog.status()
                    if self.is_local():
                        with catalog.connect() as conn:
                            engine["visionBudget"] = figure_ai.status(conn)
                    return self.json(200, {"libraries":catalog.libraries(),"engine":engine})
                if method=="POST" and path=="/api/figure-budget" and self.is_local():
                    daily = self.body()["daily"]
                    if type(daily) is not int or not 0 <= daily <= 200:
                        raise ValueError("每日上限应为 0 到 200 次。")
                    with catalog.connect() as conn:
                        conn.execute("UPDATE vision_usage SET daily=? WHERE id=1", (daily,))
                    return self.json(200, {"ok":True})
                if method=="POST" and path=="/api/figure-analysis" and self.is_local():
                    data = self.body()
                    return self.json(200, figure_ai.analyze(catalog,data["id"],data["slot"],data["updated"]))
                if method == "POST" and path == "/api/libraries":
                    body = self.body()
                    return self.json(201, catalog.create(body.get("name"),body.get("mode","auto")))
                if method == "POST" and path == "/api/pair-code" and self.is_local():
                    library = params.get("library","")
                    if library:
                        catalog.get_library(library)
                    token = pairing.issue(library)
                    return self.json(200, {"urls":[f"http://{ip}:{self.server.server_port}/#p={token}" for ip in lan]})
                if method == "POST" and path == "/api/revoke" and self.is_local():
                    pairing.clear()
                    return self.json(200, {"ok":True})
                if method == "POST" and path == "/api/ocr-model" and self.is_local():
                    catalog.ocr.prepare()
                    return self.json(202, {"ok":True})
                if method == "POST" and path == "/api/model" and self.is_local():
                    catalog.prepare_model()
                    return self.json(202, {"ok":True})
                if method == "POST" and path == "/api/recognize":
                    from PIL import Image, ImageOps
                    size = self.length(25 * 1024 * 1024)
                    try:
                        with Image.open(io.BytesIO(self.rfile.read(size))) as image:
                            if image.width * image.height > 50000000:
                                raise ValueError("照片过大，请裁剪到题目区域。")
                            original = ImageOps.exif_transpose(image)
                            feature = figures.feature(original)
                            if params.get("shape")=="1":
                                if not feature:
                                    raise ValueError("没有检测到轮廓，请换个选区。")
                                return self.json(200, {"feature":feature.hex()})
                            text, warning = catalog.read_image(enhance(original))
                    except (OSError, Image.DecompressionBombError):
                        raise ValueError("无法读取照片，请选择 JPG 或 PNG 图片。")
                    if not text.strip() and not feature:
                        raise ValueError(warning or "未识别到文字，请靠近题目重拍。")
                    return self.json(200, {"text":text, "warning":warning, "feature":feature.hex()})
                if method == "POST" and path == "/api/restore" and self.is_local():
                    size = self.length(1024 * 1024 * 1024)
                    with tempfile.NamedTemporaryFile(delete=False,suffix=".zip") as target:
                        temp = Path(target.name)
                        try:
                            remaining = size
                            while remaining:
                                chunk = self.rfile.read(min(1024*1024,remaining))
                                if not chunk:
                                    raise ValueError("上传中断。")
                                target.write(chunk)
                                remaining -= len(chunk)
                        except Exception:
                            target.close()
                            temp.unlink(missing_ok=True)
                            raise
                    try:
                        return self.json(201,restore_library(catalog,temp))
                    finally:
                        temp.unlink(missing_ok=True)
                if len(segments) >= 3 and segments[:2] == ["api","libraries"]:
                    key = segments[2]
                    if len(segments)==3 and method=="GET":
                        return self.json(200,catalog.detail(key))
                    if len(segments)==3 and method=="POST":
                        return self.json(200,catalog.rename(key,self.body().get("name")))
                    if len(segments)==3 and method=="DELETE" and self.is_local():
                        with catalog.job:
                            snapshot(catalog,key,"题库回收")
                            catalog.delete_library(key)
                        return self.json(200,{"ok":True})
                    if len(segments)==4:
                        action = segments[3]
                        if action=="organize" and method=="POST":
                            payload = self.body()
                            with catalog.job:
                                snapshot(catalog,key,"整理前")
                                catalog.organize(key,payload)
                            return self.json(200, {"ok":True})
                        if action=="scan" and method=="POST":
                            result = upload_scan(catalog, key, params.get("name") or "扫描试卷",
                                                 self.rfile, self.length(LIMIT), params.get("auto")=="1")
                            return self.json(200, result)
                        if action=="upload" and method=="POST":
                            result = catalog.upload(key,params.get("name",""),self.rfile,self.length(LIMIT),params.get("auto")=="1")
                            return self.json(200,result)
                        if action=="build" and method=="POST":
                            catalog.queue(key)
                            return self.json(202,{"ok":True})
                        if action=="items" and method=="GET":
                            return self.json(200,catalog.items(key,params.get("document",""),params.get("review")=="1",int(params.get("offset","0")),issue=params.get("issue",""),complete=params.get("complete")=="1"))
                        if action=="search" and method=="POST":
                            data = self.body()
                            picture = bytes.fromhex(data["feature"])
                            if len(picture)!=256:
                                raise ValueError("图片特征无效，请重选照片。")
                            return self.json(200,catalog.lookup(key, data.get("query",""), answered=data.get("answered",False),
                                            document=data.get("document",""),complete=True,picture=picture))
                        if action=="search" and method=="GET":
                            return self.json(200, catalog.lookup(key, params.get("q",""), int(params.get("limit","12")),
                                params.get("similar",""), params.get("answered")=="1", params.get("document",""),complete=params.get("complete")=="1"))
                        if action=="jsonl" and method=="GET":
                            catalog.get_library(key)
                            temp = tempfile.NamedTemporaryFile(delete=False,suffix=".jsonl")
                            try:
                                with temp, catalog.connect() as conn:
                                    for row in conn.execute("SELECT i.*,d.name source FROM items i JOIN documents d ON d.id=i.document WHERE i.library=?", (key,)):
                                        temp.write((json.dumps(dict(row),ensure_ascii=False)+"\n").encode())
                                return self.stream_file(Path(temp.name),"questions-"+key[:8]+".jsonl",True)
                            finally:
                                Path(temp.name).unlink(missing_ok=True)
                        if action=="export" and method=="GET":
                            backup = export_library(catalog,key)
                            try:
                                return self.stream_file(backup,"family-knowledge-"+key[:8]+".zip",True)
                            finally:
                                backup.unlink(missing_ok=True)
                if len(segments)==4 and segments[:2]==["api","figures"] and method=="GET":
                    with catalog.connect() as conn:
                        pic = conn.execute("SELECT photo FROM figures WHERE item=? AND slot=?",
                                           (segments[2],int(segments[3]))).fetchone()
                    if not pic:
                        return self.json(404,{"error":"配图已移除。"})
                    self.send_response(200)
                    self.headers_common()
                    self.send_header("Content-Type","image/jpeg")
                    self.send_header("Content-Length",str(len(pic["photo"])))
                    self.end_headers()
                    return self.wfile.write(pic["photo"])
                if len(segments)==3 and segments[:2]==["api","files"] and method=="GET":
                    file,name = catalog.file(segments[2])
                    if "page" in params:
                        number = int(params["page"])
                        if file.suffix==".pdf":
                            data = preview(file, number)
                        else:
                            img = figures.source_image(file,number)
                            img.thumbnail((1800,1800))
                            output = io.BytesIO()
                            img.save(output,"JPEG",quality=90)
                            data = output.getvalue()
                        self.send_response(200)
                        self.headers_common()
                        self.send_header("Content-Type", "image/jpeg")
                        self.send_header("Content-Length", str(len(data)))
                        self.end_headers()
                        return self.wfile.write(data)
                    return self.stream_file(file,name)
                if len(segments)==4 and segments[:2]==["api","documents"] and method=="POST":
                    catalog.change_job(segments[2],segments[3])
                    return self.json(200,{"ok":True})
                if len(segments)==3 and segments[:2]==["api","documents"] and method=="DELETE":
                    with catalog.job:
                        doc = catalog.document(segments[2])
                        snapshot(catalog,doc["library"],"资料回收",doc["id"])
                        catalog.delete_document(doc["id"])
                    return self.json(200,{"ok":True})
                if len(segments)==3 and segments[:2]==["api","items"] and method=="POST":
                    catalog.edit_item(segments[2],self.body(12 * 1024**2))
                    return self.json(200,{"ok":True})
                return self.json(404,{"error":"找不到这个页面或功能。"})
            except (BrokenPipeError,ConnectionResetError):
                return
            except PermissionError as exc:
                return self.json(403,{"error":str(exc)})
            except (ValueError,KeyError,TypeError) as exc:
                return self.json(400,{"error":str(exc)[:250] or "请求不可用。"})
            except Exception as exc:
                print("Request error:", type(exc).__name__, str(exc)[:150], flush=True)
                return self.json(500,{"error":"操作未完成，请检查文件或重试。"})

    return HTTPServer((host,port),Handler)


def install_desktop():
    from tkinter import messagebox
    if not messagebox.askyesno("安装知库", "将程序安装到本机用户目录并创建桌面快捷方式？"):
        return
    destination = Path(os.environ["LOCALAPPDATA"]) / "Zhiku" / "Zhiku.exe"
    try:
        if Path(sys.executable) != destination:
            destination.parent.mkdir(exist_ok=True)
            partial = destination.with_suffix(".part")
            shutil.copyfile(sys.executable, partial)
            partial.replace(destination)
        script = """
        $ErrorActionPreference = 'Stop'
        $shell = New-Object -ComObject WScript.Shell
        $link = $shell.CreateShortcut((Join-Path $shell.SpecialFolders.Item('Desktop') '知库.lnk'))
        $link.TargetPath = $env:ZHIKU_PROGRAM
        $link.Save()
        """
        subprocess.run(["powershell.exe","-NoProfile","-NonInteractive","-Command",script],
                       env={**os.environ, "ZHIKU_PROGRAM":str(destination)},check=True,
                       creationflags=subprocess.CREATE_NO_WINDOW,timeout=20)
        messagebox.showinfo("安装完成", "下次可直接双击桌面上的「知库」。")
    except (OSError, subprocess.SubprocessError):
        messagebox.showerror("安装未完成", "请检查用户目录和桌面是否可写。也可直接双击当前程序运行。")


def desktop(catalog, server, address):
    import tkinter as tk
    from tkinter import ttk
    window = tk.Tk()
    window.title("知库 · 家庭私人知识库")
    window.resizable(False, False)
    frame = ttk.Frame(window, padding=24)
    frame.pack()
    ttk.Label(frame, text="知库已启动", font=("Microsoft YaHei UI", 16, "bold")).pack(anchor="w")
    ttk.Label(frame, text="使用手机或电脑时请保留此窗口，最小化后仍可继续整理。").pack(pady=12)
    ttk.Label(frame, text=address).pack(anchor="w")
    ttk.Button(frame, text="打开知识库", command=lambda: webbrowser.open(address)).pack(fill="x", pady=8)
    ttk.Button(frame, text="查看数据目录", command=lambda: os.startfile(catalog.root)).pack(fill="x")
    if Path(sys.executable).parent != Path(os.environ["LOCALAPPDATA"]) / "Zhiku":
        ttk.Button(frame, text="安装到本机并创建桌面快捷方式", command=install_desktop).pack(fill="x", pady=(8,0))
    ttk.Button(frame, text="退出服务", command=window.destroy).pack(fill="x", pady=8)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    window.after(200, lambda: webbrowser.open(address))
    try:
        window.mainloop()
    finally:
        server.shutdown()


def main():
    frozen = getattr(sys, "frozen", False)
    location = Path(os.environ.get("LOCALAPPDATA",Path.home())) / "Zhiku" if frozen else ROOT
    parser = argparse.ArgumentParser()
    parser.add_argument("--data",default=str(location / "data"))
    parser.add_argument("--port",type=int,default=8766)
    parser.add_argument("--headless",action="store_true")
    parser.add_argument("--open",action="store_true")
    parser.add_argument("--local-only",action="store_true")
    args = parser.parse_args()
    catalog = Catalog(args.data, start=False, recover=False)
    try:
        server = make_server(catalog,args.port,"127.0.0.1" if args.local_only else "0.0.0.0")
    except OSError:
        if not frozen or args.headless:
            raise
        from tkinter import messagebox
        messagebox.showerror("启动知库", "本地端口已占用，请检查知库是否已运行。")
        return
    with catalog.connect() as conn:
        conn.execute("UPDATE documents SET status='queued' WHERE status='running'")
    threading.Thread(target=catalog.loop, daemon=True, name="document-worker").start()
    address = f"http://127.0.0.1:{server.server_port}/"
    print("家庭知识库已启动：" + address,flush=True)
    if args.open and not frozen:
        webbrowser.open(address)
    try:
        if frozen and not args.headless:
            desktop(catalog, server, address)
        else:
            server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        catalog.stop.set()
        server.server_close()


if __name__ == "__main__":
    main()
