import socket
import webbrowser
from pathlib import Path
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

root = Path(__file__).resolve().parent
assets = {"index.html","homework.html","knowledge.html","sw.js","homework.webmanifest","knowledge.webmanifest","qr.js"}

assets.update({"concepts.js","app.js","batch.js","documents.js"})
assets.update("vendor/"+f.name for f in (root/"vendor").iterdir() if f.is_file())
assets.update("ocr/"+f.name for f in (root/"ocr").iterdir() if f.is_file())

class Preview(SimpleHTTPRequestHandler):
    extensions_map = {**SimpleHTTPRequestHandler.extensions_map, ".mjs":"text/javascript", ".js":"text/javascript"}

    def do_GET(self):
        if self.path == "/connect":
            links = sorted({ip for ip in socket.gethostbyname_ex(socket.gethostname())[2] if not ip.startswith("127.")})
            body = '<meta charset="utf-8"><title>手机预览</title><h2>手机连接同一 Wi-Fi 后扫码</h2><p>浏览器数据按网址独立保存。切换网址前请导出备份。</p><script src="/qr.js"></script>'
            for ip in links:
                url = f"http://{ip}:8787/"
                body += f'<p>{url}</p><canvas></canvas><script>PairQR.draw(document.querySelectorAll("canvas")[document.querySelectorAll("canvas").length-1],"{url}")</script>'
            if not links:
                body += "<p>请检查电脑的网络连接。</p>"
            data = body.encode()
            self.send_response(200)
            self.send_header("Content-Type","text/html;charset=utf-8")
            self.send_header("Content-Length",str(len(data)))
            self.end_headers()
            self.wfile.write(data)
            return
        if self.path != "/" and self.path not in {"/"+name for name in assets}:
            self.send_error(404)
            return
        super().do_GET()

    def do_HEAD(self):
        self.send_error(405)

    def __init__(self,*args,**kwargs):
        super().__init__(*args,directory=str(root),**kwargs)

if __name__=="__main__":
    with ThreadingHTTPServer(("0.0.0.0",8787),Preview) as server:
        webbrowser.open("http://127.0.0.1:8787/connect")
        server.serve_forever()
