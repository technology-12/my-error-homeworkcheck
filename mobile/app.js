
"use strict";
const homework=mode==="homework", groupLabel=homework?"孩子":"题库";
const causes=["待判断","不会起步","原理理解有误","方法不熟","计算或抄写错误","审题遗漏"];
const $=id=>document.getElementById(id);
const esc=s=>String(s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const btn=(label,action,id="",style="")=>`<button type="button" class="${style}" data-act="${action}" data-id="${esc(id)}">${label}</button>`;
const file=(label,id,attrs)=>`<label class="file">${label}<input type="file" id="${id}" ${attrs}></label>`;
const opts=(values,current)=>values.map(v=>`<option ${v===current?"selected":""}>${esc(v)}</option>`).join("");
let db,rows=[],group="",query="",filter="",page="list",current,queue=[],limit=10,busy=false;
function message(text){$("msg").textContent=text;window.scrollTo(0,0)}
function openStore(){
 return new Promise((resolve,reject)=>{
  const req=indexedDB.open("family-mobile-"+mode,1);
  req.onupgradeneeded=()=>req.result.createObjectStore("records",{keyPath:"id"});
  req.onerror=()=>reject(req.error);
  req.onsuccess=()=>resolve(req.result);
 });
}
function transaction(work){
 return new Promise((resolve,reject)=>{
  const tx=db.transaction("records",work?"readwrite":"readonly");
  const store=tx.objectStore("records");
  let read,error;
  tx.oncomplete=()=>resolve(read&&read.result);
  tx.onabort=()=>reject(error||Error("保存失败，请检查剩余空间。"));
  if(!work){read=store.getAll();return}
  try{work(store,reason=>{error=Error(reason);tx.abort()})}
  catch(e){error=e;tx.abort()}
 });
}
async function refresh(){
 rows=(await transaction()).sort((a,b)=>b.created-a.created);
}
async function save(row){
 await transaction((store,abort)=>{
  const req=store.get(row.id);
  req.onsuccess=()=>{
   if((req.result?req.result.rev:0)!==row.rev)return abort("资料已更新，请重新打开题目。");
   store.put({...row,rev:row.rev+1});
  };
 });
 await refresh();
}
function picture(r,thumb=""){return r.photo?`<img loading="lazy" class="${thumb}" src="${r.photo}" alt="题目照片">`:""}
function results(){
 const hits=matches();
 $("cards").innerHTML=`<small>找到 ${hits.length} 条</small>`+hits.slice(0,limit).map(r=>`<article>
 <small>${esc(r.group)} · ${new Date(r.created).toLocaleDateString()} ${esc(r.cause)}</small>
 ${picture(r,"thumb")}<p>${esc(r.text.slice(0,130)||"照片题")}</p><small>${esc(r.tags)}</small>
 <div class="row">${btn("查看 / 编辑","edit",r.id)}${btn("再做一次","practice",r.id)}</div></article>`).join("")+
 (hits.length>limit?btn("查看更多","more"):!hits.length?"<section>暂无匹配内容。可拍照录入或调整筛选。</section>":"");
}
function render(){
 $("nav").innerHTML=[["list",homework?"错题":"题库"],["edit","拍题"],["practice",homework?"复习":"自测"],["backup","备份"]].map(([a,t])=>btn(t,a,"",a===page?"primary":"")).join("");
 const groups=Array.from(new Set(rows.map(r=>r.group)));
 const v=$("view");
 if(page==="list"){
  const items=rows.filter(r=>!group||r.group===group);
  v.innerHTML=`<section class="hero">${homework?"今天待复习":"已收录题目"}<strong>${homework?items.filter(r=>r.due<=Date.now()).length:items.length} 道</strong>
  <div class="row">${btn("拍照录入","edit")}${btn(homework?"开始复习":"开始自测","practice")}</div></section>
  <div class="row">${btn("连续扫描 · 导入试卷","batch")}</div>
  ${groups.length?`<label>${groupLabel}<select id="group"><option value="">全部${groupLabel}</option>${opts(groups,group)}</select></label>`:""}
  <label>搜索题干、标签或答案<input type="search" id="query" value="${esc(query)}" placeholder="例如 摩擦力"></label>
  <label class="check"><input type="checkbox" id="related" ${related?"checked":""}>包含相关知识点</label>
  ${homework?`<label>按错因筛选<select id="filter"><option value="">全部错因</option>${opts(causes,filter)}</select></label>`:""}
  ${reminder()}<div id="cards"></div>`;results();
 }else if(page==="batch"){showBatch()}else if(page==="edit"){
  v.innerHTML=`<form id="entry"><section><h2>${current.id?"编辑题目":"添加题目"}</h2>
  <div class="row">${file("直接拍照","camera",'accept="image/*" capture="environment"')}${file("相册选图","album",'accept="image/*"')}</div>
  ${toolsForPhoto()}<small>照片压缩保存在本机。可以稍后补文字和标签，方便搜索。</small>
  <label>${groupLabel}名称<input required id="name" maxlength="60" value="${esc(current.group)}"></label>
  ${groups.length?`<select id="existing" aria-label="选择已有名称"><option value="">选择已有${groupLabel}</option>${opts(groups,"")}</select>`:""}
  <label>题干<textarea id="text">${esc(current.text)}</textarea></label>
  ${btn("推荐知识点","suggest")}<small id="suggestion"></small><label>标签<input id="tags" value="${esc(current.tags)}" placeholder="物理 摩擦力"></label>
  ${homework?`<label>错因<select id="cause">${opts(causes,current.cause)}</select></label>`:""}
  <label>参考答案与提示<textarea id="answer">${esc(current.answer)}</textarea></label>
  <div class="row"><button class="primary">保存到本机</button>${btn("取消","list")}</div></section></form>`;
 }else if(page==="practice"){
  const r=current;
  v.innerHTML=r?`<article><small>${esc(r.group)} · ${esc(r.tags)}</small>${picture(r)}<p>${esc(r.text)}</p>
  <details><summary>查看答案</summary><p>${esc(r.answer||"尚未填写答案")}</p></details>
  ${homework?`<small>独立完成两天后复查，还需练习明天再做。</small><div class="row">${btn("独立完成","done","2","primary")}${btn("还需练习","done","1")}</div>`:btn("下一题","done")}</article>`:
  `<section>本轮暂无题目。${btn("返回列表","list")}</section>`;
 }else{
  v.innerHTML=`<section><h2>备份与换机</h2><p>共 ${rows.length} 条记录，含全部${groupLabel}及压缩照片。清理浏览器数据可能导致记录丢失。</p>
  ${btn("申请持久存储","persist")} ${btn("导出完整备份","export","","primary")}<small>保存 JSON 文件到手机文件夹，确认可以找到。备份含个人资料，请妥善保管。</small>
  ${file("导入手机版备份","restore",'accept=".json,application/json"')}<small>只支持同一工具的手机版备份。按编号合并，跳过已有记录。两个工具分别备份。</small></section>
  <section><h2>离线使用</h2><p>提前下载 PDF 和中文识别组件，约 9 MB。请在有网时准备。</p>${btn("准备离线识别","prepare")}</section>
  <section><h2>与电脑互传</h2>
  ${homework?`<p>手机 → 电脑，导出上方完整备份，在新版电脑错题本「数据与备份」选择「合并手机错题」。</p>
  ${file("读取电脑错题本备份","desktop",'accept=".json"')}<small>迁移题干、原图、答案、标签和错因，复习进度重新开始。同名孩子归到一起。</small>`:
  `<p>手机 → 电脑，选择题库后导出，电脑知库中作为资料导入。只传文字、标签和答案，照片请先补题干。</p>
  <select aria-label="选择题库" id="transferGroup">${opts(groups,group)}</select>
  ${btn("导出电脑知库 JSONL","jsonl")}
  <p>电脑 → 手机，在电脑知库导出 JSONL，再到这里导入。</p>${btn("导入电脑题库","batch")}`}</section>`;
 }
}
async function run(task){
 if(busy){message("正在处理，请稍候再操作。");return}
 busy=true;
 try{await task()}catch(e){message(e.message||"操作失败，请重新尝试。")}finally{busy=false}
}
function download(content=JSON.stringify({mode,version:1,rows}),ext="json"){
 const url=URL.createObjectURL(new Blob([content],{type:"application/json"}));
 const link=document.createElement("a");
 link.href=url;link.download=mode+"-"+Date.now()+"."+ext;
 document.body.appendChild(link);link.click();link.remove();
 if(ext==="json")try{localStorage.setItem(mode+"-export",String(Date.now()))}catch(e){}
 message("已请求导出，请检查下载文件。");
 setTimeout(()=>URL.revokeObjectURL(url),60000);
}
async function restore(blob,desktop=false){
 const parsed=JSON.parse(await blob.text());
 const data=desktop?fromDesktop(parsed):parsed;
 if(data.mode!==mode||data.version!==1||!Array.isArray(data.rows))throw Error("请选择本工具手机版的 JSON 备份。");
 for(const r of data.rows){
  if(!r||!["id","group","tags","cause","text","answer","photo"].every(k=>typeof r[k]==="string")||
    !r.id||!r.group||![r.created,r.due,r.rev].every(Number.isSafeInteger)||
    (r.photo&&!/^data:image\/jpeg;base64,[a-zA-Z0-9+/=]+$/.test(r.photo)))throw Error("备份内容有误，未导入。");
 }
 if(!confirm("合并 "+data.rows.length+" 条记录？重复编号将跳过。"))return;
 let count=0;
 await transaction(store=>{
  const seen=new Set();
  for(const row of data.rows){
   if(seen.has(row.id))continue;
   seen.add(row.id);
   const req=store.get(row.id);
   req.onsuccess=()=>{if(!req.result){store.add(row);count++}};
  }
 });
 await refresh();render();message("已导入 "+count+" 条记录。");
}
let original="",cropStart=null;
function toolsForPhoto(){
 return `<div id="preview">${picture(current)}</div>
 <div id="tools" ${current.photo?"":"hidden"}>
 <div class="row">${btn("旋转","rotate")}${btn("裁剪","crop")}${btn("还原","reset")}</div>
 <div id="adjust" hidden>
 <label>纠偏 <output id="degrees">0°</output><input type="range" id="angle" min="-12" max="12" step="0.5" value="0"></label>
 <small id="tip">点照片中题目的左上角，再点右下角。只纠偏可直接应用。</small>
 <div class="row">${btn("应用","apply")}${btn("取消","stop")}</div></div>
 <button id="recognize" type="button" data-act="ocr" class="primary">识别文字</button>
 <small id="progress" role="status">首次使用约下载 6 MB。照片在本机识别，适合清晰印刷体。</small>
 <div id="result" hidden><label>请核对题号、公式和数字<textarea id="draft"></textarea></label>
 ${btn("追加到题干","accept")} ${btn("舍弃","reject")}</div></div>`;
}
function preview(){
 $("preview").innerHTML=picture(current);
 $("tools").hidden=!current.photo;
 $("adjust").hidden=true;
 $("angle").value=0;
 $("degrees").textContent="0°";
 cropStart=null;
}
function rotate(degrees){
 const img=$("preview").querySelector("img");
 if(!img.naturalWidth)throw Error("请等待图片加载。");
 const a=degrees*Math.PI/180;
 const w=img.naturalWidth,h=img.naturalHeight;
 const canvas=document.createElement("canvas");
 canvas.width=Math.round(Math.abs(w*Math.cos(a))+Math.abs(h*Math.sin(a)));
 canvas.height=Math.round(Math.abs(w*Math.sin(a))+Math.abs(h*Math.cos(a)));
 const ctx=canvas.getContext("2d");
 ctx.fillStyle="white";ctx.fillRect(0,0,canvas.width,canvas.height);
 ctx.translate(canvas.width/2,canvas.height/2);ctx.rotate(a);
 ctx.drawImage(img,-w/2,-h/2);
 return canvas;
}
let rect=null;
function adjust(){
 const canvas=rotate(Number($("angle").value));
 rect=null;cropStart=null;
 $("preview").querySelector("img").hidden=true;
 $("preview").appendChild(canvas);
 $("preview").querySelector("canvas:not(:last-child)")?.remove();
 $("adjust").hidden=false;
 $("degrees").textContent=$("angle").value+"°";
 $("tip").textContent="点题目的左上角，再点右下角。只纠偏可直接应用。";
 canvas.onclick=e=>{
  const b=canvas.getBoundingClientRect();
  const x=Math.round((e.clientX-b.left)*canvas.width/b.width);
  const y=Math.round((e.clientY-b.top)*canvas.height/b.height);
  const ctx=canvas.getContext("2d");
  ctx.drawImage(rotate(Number($("angle").value)),0,0);
  ctx.strokeStyle="#006aff";ctx.lineWidth=3*canvas.width/b.width;
  if(!cropStart){
   rect=null;cropStart={x,y};
   ctx.strokeRect(x-5,y-5,10,10);
   $("tip").textContent="再点对角确定范围。";
  }else{
   rect=[Math.min(x,cropStart.x),Math.min(y,cropStart.y),Math.abs(x-cropStart.x),Math.abs(y-cropStart.y)];
   cropStart=null;
   ctx.strokeRect(...rect);
   $("tip").textContent="应用后保留蓝框部分。点图可重选。";
  }
 };
}
function applyPhoto(canvas){
 const data=canvas.toDataURL("image/jpeg",.93);
 if(!data.startsWith("data:image/jpeg"))throw Error("图片处理失败，请重试。");
 current.photo=data;preview();
}
function loadEngine(){
 if(window.Tesseract)return Promise.resolve();
 return new Promise((resolve,reject)=>{
  const script=document.createElement("script");
  script.src="./ocr/tesseract.min.js";
  script.onload=resolve;script.onerror=reject;
  document.head.appendChild(script);
 });
}
async function recognize(source=current.photo,label=$("progress"),batch=false){
 if(!window.Worker||!window.WebAssembly){
  label.textContent="此浏览器不支持本地识别。可换系统浏览器，或先保存照片。";return;
 }
 label.textContent="正在准备中文识别，请保持页面打开…";
 const base=new URL("./ocr/",location.href).href;
 let worker,timer,expired=false;
 const job=async()=>{
  await loadEngine();
  if(expired)return;
  worker=await Tesseract.createWorker("chi_sim",1,{
   workerPath:base+"worker.min.js",workerBlobURL:false,
   corePath:base+"tesseract-core-lstm.wasm.js",langPath:base.slice(0,-1),
   cacheMethod:"none",errorHandler:()=>{},
   logger:event=>{
    if(!expired&&event.status==="recognizing text")label.textContent="正在识别 "+Math.round(event.progress*100)+"%";
   }
  });
  if(expired){await worker.terminate();return}
  let data=await worker.recognize(source);
  const img=!batch&&$("preview").querySelector("img");
  if(img&&!expired&&img.naturalWidth>650&&img.naturalWidth>img.naturalHeight*2){
   const small=document.createElement("canvas");
   small.width=Math.round(img.naturalWidth*.6);
   small.height=Math.round(img.naturalHeight*.6);
   small.getContext("2d").drawImage(img,0,0,small.width,small.height);
   const retry=await worker.recognize(small);
   if(retry.data.text.trim()&&retry.data.confidence>=data.data.confidence)data=retry;
  }
  return data.data.text.trim().replace(/([\u3400-\u9fff]) +(?=[\u3400-\u9fff])/g,"$1");
 };
 try{
  const timeout=new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error()),65000)});
  const text=await Promise.race([job(),timeout]);
  if(batch)return text;
  if(!text){label.textContent="未识别到文字，请裁剪到单题后重试。";return}
  $("draft").value=text;$("result").hidden=false;
  label.textContent="识别完成。确认追加后再保存。";
 }catch(e){
  if(batch)return "";
  label.textContent="识别未完成。请联网重试或直接保存照片。";
 }finally{
  expired=true;clearTimeout(timer);
  if(worker)await worker.terminate();
 }
}
function reminder(){
 try{
  const date=Number(localStorage.getItem(mode+"-export"));
  return rows.length&&Date.now()-date>7*86400000?"<small>本周尚未导出，建议到「备份」保存资料。</small>":"";
 }catch(e){return ""}
}

async function photo(blob,batch=false){
 const url=URL.createObjectURL(blob);
 try{
  const img=new Image();
  await new Promise((ok,no)=>{img.onload=ok;img.onerror=()=>no(Error("图片无法读取，请改用 JPG 或 PNG。"));img.src=url});
  const scale=Math.min(1,1800/Math.max(img.width,img.height));
  const canvas=document.createElement("canvas");
  canvas.width=Math.max(1,Math.round(img.width*scale));
  canvas.height=Math.max(1,Math.round(img.height*scale));
  const ctx=canvas.getContext("2d");
  ctx.fillStyle="white";ctx.fillRect(0,0,canvas.width,canvas.height);
  ctx.drawImage(img,0,0,canvas.width,canvas.height);
  const result=canvas.toDataURL("image/jpeg",.87);
  if(!result.startsWith("data:image/jpeg"))throw Error("照片过大，请裁剪后重试。");
  if(batch)return result;
  original=current.photo=result;
  $("result").hidden=true;preview();
 }finally{URL.revokeObjectURL(url)}
}
document.addEventListener("input",e=>{
 if(e.target.id==="angle")adjust();
 if(e.target.id==="query"){query=e.target.value;limit=10;results()}
});
document.addEventListener("change",e=>{
 const el=e.target;
 if(el.id==="related"){related=el.checked;results()}
 if(el.id==="group"){group=el.value;render()}
 if(el.id==="filter"){filter=el.value;results()}
 if(el.id==="existing"&&el.value)$("name").value=el.value;
 if(el.files&&el.files.length){
  if(page==="batch"){const files=Array.from(el.files);el.value="";run(()=>readBatch(files));return}
  const blob=el.files[0];el.value="";
  run(async()=>{
   if(el.id==="restore"||el.id==="desktop")await restore(blob,el.id==="desktop");
   else{message("正在读取照片…");await photo(blob);message("照片已选好，请在下方保存。")}
  });
 }
});
document.addEventListener("submit",e=>{
 e.preventDefault();
 run(async()=>{
  if(!$("adjust").hidden)throw Error("请先应用或取消裁剪。");
  if(!$("result").hidden)throw Error("请先追加或舍弃识别文字。");
  const text=$("text").value.trim();
  const name=$("name").value.trim();
  if(!name||(!text&&!current.photo))throw Error("请填写名称，并添加照片或题干。");
  await save({...current,id:current.id||Date.now()+"-"+Math.random().toString(36).slice(2),group:name,text,
   tags:$("tags").value.trim(),answer:$("answer").value.trim(),cause:homework?$("cause").value:""});
  group=name;query=filter="";page="list";render();message("已保存到本机。");
 });
});
document.addEventListener("click",e=>{
 const target=e.target.closest("[data-act]");
 if(!target)return;
 run(async()=>{
  const {act,id}=target.dataset;
  if(act==="suggest"){
   const proposed=suggest($("text").value);
   $("suggestion").textContent=proposed?"已追加建议，可直接修改。":"请补充题干或手动填写标签。";
   $("tags").value=Array.from(new Set(($("tags").value+" "+proposed).trim().split(/\s+/))).join(" ");
   return;
  }
  if(act==="jsonl")return exportBank();
  if(page==="batch"){
   if(act==="commit")return commitBatch();
   if($("batchList").childElementCount&&!confirm("离开会丢弃未保存的试题，继续吗？"))return;
  }
  if(act==="reset"){current.photo=original;preview();return}
  if(act==="stop"){preview();return}
  if(act==="rotate"){applyPhoto(rotate(90));return}
  if(act==="crop"){adjust();return}
  if(act==="apply"){
   if(cropStart||rect&&(rect[2]<30||rect[3]<30))throw Error("请完整选择题目范围。");
   const rotated=rotate(Number($("angle").value));
   if(!rect){applyPhoto(rotated);return}
   const canvas=document.createElement("canvas");
   canvas.width=rect[2];canvas.height=rect[3];
   canvas.getContext("2d").drawImage(rotated,...rect,0,0,canvas.width,canvas.height);
   applyPhoto(canvas);return;
  }
  if(act==="ocr"){
   if(!$("adjust").hidden){message("请先应用或取消裁剪。");return}
   if(!$("result").hidden&&!confirm("重新识别会替换未追加的结果，继续吗？"))return;
   $("result").hidden=true;
   await recognize();return;
  }
  if(act==="accept"||act==="reject"){
   if(act==="accept")$("text").value=[$("text").value,$("draft").value].filter(Boolean).join("\n");
   $("result").hidden=true;return;
  }
  if(act==="prepare"){
   const worker=navigator.serviceWorker?.controller;
   if(!worker||!window.MessageChannel)return message("请使用 HTTPS 入口，待离线就绪后刷新再试。");
   message("正在准备 PDF 和中文识别组件，请保持页面打开…");
   const channel=new MessageChannel();
   const ready=await new Promise(resolve=>{
    const timer=setTimeout(()=>resolve(false),90000);
    channel.port1.onmessage=e=>{clearTimeout(timer);resolve(e.data)};
    worker.postMessage("prepare",[channel.port2]);
   });
   channel.port1.close();
   return message(ready?"离线组件已备好。请保留当前浏览器的网站数据。":"未能备齐组件，请联网并检查剩余空间后重试。");
  }
  if(act==="persist"){
   if(!navigator.storage||!navigator.storage.persist){message("此浏览器未提供持久存储申请，请定期导出。");return}
   message(await navigator.storage.persist()?"已获持久存储权限，仍请保留外部备份。":"浏览器未授予权限，请定期导出备份。");
   return;
  }
  if(act==="more"){limit+=10;results();return}
  if(act==="export"){await refresh();download();return}
  if(page==="edit"&&act!=="edit"&&!confirm("放弃本次未保存的输入？"))return;
  if(act==="edit"){
   if(page==="edit")return;
   current=id?{...rows.find(r=>r.id===id)}:{group:group||(homework?"孩子一":"我的题库"),cause:causes[0],photo:"",text:"",tags:"",answer:"",created:Date.now(),due:0,rev:0};
  }
  if(act==="edit")original=current.photo;
  if(act==="practice"){
   queue=id?rows.filter(r=>r.id===id):matches().filter(r=>!homework||r.due<=Date.now());
   current=queue.shift();
  }
  if(act==="done"){
   if(homework)await save({...current,due:Date.now()+Number(id)*86400000});
   current=queue.shift();
  }else page=act;
  render();message("");
 });
});
async function start(){
 try{
  db=await openStore();await refresh();render();
 }catch(e){message("本机存储未能打开，请在系统浏览器用普通模式访问，确认有剩余空间。");return}
 if("serviceWorker" in navigator&&isSecureContext){
  try{
   await navigator.serviceWorker.register("./sw.js");
   await navigator.serviceWorker.ready;
   if(await caches.match(new URL("./"+mode+".html",location.href).href))$("status").textContent="离线就绪 · 记录仅在此浏览器，请定期备份。";
  }catch(e){$("status").textContent="离线准备失败，请在联网时使用并定期备份。"}
 }else $("status").textContent="当前入口需联网打开。记录保存在此浏览器。";
}
start();
