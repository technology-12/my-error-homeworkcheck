"""Run with the packaged interpreter, -I -B and the app's Resources path."""
import io,sys,tempfile
from pathlib import Path
sys.path.insert(0,sys.argv[1])
from catalog import Catalog
from PIL import Image, ImageDraw, ImageFont
from pillow_heif import register_heif_opener
from parsers import recognize, pages
import docx,openpyxl
register_heif_opener()
with tempfile.TemporaryDirectory() as folder:
    test=Catalog(folder,start=False)
    lid=test.create('测试')['id']
    image=Image.new('RGB',(1500,380),'white')
    draw=ImageDraw.Draw(image)
    font=ImageFont.truetype('/System/Library/Fonts/STHeiti Medium.ttc',54)
    draw.text((65,80),'1. 物体在水中受到的浮力与什么有关？',font=font,fill='black')
    draw.text((65,190),'2. 求长方形的面积。',font=font,fill='black')
    print(recognize(image),flush=True)
    def upload(name,data):
        row=test.upload(lid,name,io.BytesIO(data),len(data),True)['document']
        assert test.run_one()
        doc=test.document(row['id'])
        print(name,doc['status'],doc['error'],flush=True)
        assert doc['status'] in ('review','ready')
    for fmt in ('PNG','PDF','HEIF'):
        stream=io.BytesIO()
        image.save(stream,format=fmt)
        name={'PNG':'照片.png','PDF':'扫描.pdf','HEIF':'苹果.heic'}[fmt]
        upload(name,stream.getvalue())
        assert any('浮力' in i['body'] for i in test.items(lid)['items'] if i['source']==name)
    upload('物理.txt','1. 汽车紧急刹车时乘客为什么向前倾？\n2. 植物光合作用如何产生氧气？'.encode())
    with test.connect() as c:
        count,size=c.execute('SELECT count(*),min(length(vector)) FROM vectors').fetchone()
        print('vectors',count,size)
        assert count>=5 and size==2048
    test=Catalog(folder,start=False)
    for query,expected in [('阿基米德原理','浮力'),('惯性现象','刹车'),('物体浸入液体所受向上的力','浮力'),('车辆突然停止，人为什么会往前冲','刹车')]:
        r=test.lookup(lid,query)
        print(query,r['mode'],[(v['body'],v['matched']) for v in r['items'][:3]],flush=True)
        assert r['mode']=='hybrid' and expected in r['items'][0]['body'] and (len(query)<7 or '语义' in r['items'][0]['matched'])
    pure=test.lookup(lid,'车辆骤停导致身体前冲')['items'][0]
    assert '刹车' in pure['body'] and pure['matched']==['语义'], pure
    with test.connect() as db:
        db.execute("DELETE FROM vectors")
    assert test.lookup(lid,'刹车')['mode']=='keyword'
    test.prepare_model()
    assert test.model_job.acquire(timeout=30)
    test.model_job.release()
    assert test.lookup(lid,'车辆骤停导致身体前冲')['mode']=='hybrid'
    print('keyword fallback and index rebuild OK')
    doc=docx.Document()
    doc.add_paragraph('1. 化学反应中质量守恒的原因是什么？')
    buf=io.BytesIO()
    doc.save(buf)
    upload('化学.docx',buf.getvalue())
    wb=openpyxl.Workbook()
    wb.active.append(['题干','答案'])
    wb.active.append(['水的化学式是什么？','H2O'])
    buf=io.BytesIO()
    wb.save(buf)
    upload('化学.xlsx',buf.getvalue())
