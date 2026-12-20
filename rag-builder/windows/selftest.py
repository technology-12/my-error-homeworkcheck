"""Test local components against a disposable library, without reading user data."""
from pathlib import Path
import sys
ROOT = Path(__file__).resolve().parent
sys.path.insert(0,str(ROOT))
import io
import tempfile
from PIL import Image
from catalog import Catalog
from portable_ocr import read
import docx,openpyxl,pypdfium2,pillow_heif
from server import make_server
import threading,urllib.request

def check():
    photo = ROOT / 'sample.png'
    with Image.open(photo) as im:
        assert '浮力' in read(im), 'Chinese OCR failed'
    print('PASS  RapidOCR')
    with tempfile.TemporaryDirectory() as tmp:
        db = Catalog(tmp,start=False)
        key = db.create('测试')['id']
        for name,data in [('sample.png',photo.read_bytes()),('physics.txt','1. 汽车紧急刹车时乘客为什么向前倾？\n2. 植物光合作用如何产生氧气？'.encode())]:
            row=db.upload(key,name,io.BytesIO(data),len(data),True)['document']
            assert db.run_one()
            assert db.document(row['id'])['status'] in ('ready','review')
        assert db.search(key,'浮力')
        print('PASS  SQLite FTS5 and image import')
        db=Catalog(tmp,start=False)
        result=db.lookup(key,'车辆骤停导致身体前冲')
        assert result['mode']=='hybrid' and '刹车' in result['items'][0]['body']
        assert '语义' in result['items'][0]['matched']
        print('PASS  BGE and persistent semantic search')
        with make_server(db,0,'127.0.0.1') as server:
            threading.Thread(target=server.serve_forever,daemon=True).start()
            try:
                with urllib.request.urlopen(f'http://127.0.0.1:{server.server_port}/',timeout=5) as reply:
                    assert reply.status==200
            finally:
                server.shutdown()
        print('PASS  local HTTP service')

if __name__=='__main__':
    check()
