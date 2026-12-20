"use strict";
let related=true;
const vectors=new Map();
const lexicon=typeof concepts==="undefined"?[]:concepts.topics.map(topic=>({
 ...topic,keys:[topic.label,...topic.terms]
}));
if(lexicon.length){
 const bytes=Int8Array.from(atob(concepts.packed),c=>c.charCodeAt(0));
 const width=bytes.length/concepts.words.length;
 concepts.words.forEach((word,i)=>vectors.set(word,bytes.subarray(i*width,(i+1)*width)));
}
function classify(text){
 const matches=[];
 for(const topic of lexicon){
  const terms=topic.keys.filter(k=>text.includes(k));
  if(terms.length)matches.push({topic,terms,weight:terms.reduce((n,t)=>n+t.length,0)});
 }
 return matches.sort((a,b)=>b.weight-a.weight);
}
function suggest(text){
 const best=classify(text)[0];
 return best?best.topic.subject+" "+best.topic.label:"";
}
function similarity(a,b){
 const x=vectors.get(a),y=vectors.get(b);
 let dot=0;
 for(let i=0;i<x.length;i++)dot+=x[i]*y[i];
 return dot/(127*127);
}
const index=new WeakMap();
function matches(){
 const words=query.trim().toLowerCase().split(/\s+/);
 const hints=related?words.map(classify):[];
 const hits=[];
 for(const r of rows){
  if(group&&r.group!==group||filter&&r.cause!==filter)continue;
  const text=[r.text,r.tags,r.answer].join(" ").toLowerCase();
  let score=0;
  for(const [i,word] of words.entries()){
   if(text.includes(word)){score+=2;continue}
   if(!hints[i]?.length){score=-1;break}
   if(!index.has(r))index.set(r,classify(text));
   let strength=0;
   for(const a of hints[i])for(const b of index.get(r)){
    if(a.topic===b.topic)strength=Math.max(strength,.8);
    for(const x of a.terms)for(const y of b.terms)strength=Math.max(strength,similarity(x,y));
   }
   if(strength<.54){score=-1;break}
   score+=strength;
  }
  if(score>=0)hits.push({r,score});
 }
 return hits.sort((a,b)=>b.score-a.score).map(hit=>hit.r);
}

function showBatch(){
 const names=[...new Set(rows.map(r=>r.group))];
 $("view").innerHTML=`<section><h2>扫描与导入</h2>
 <label>${groupLabel}名称<input id="name" maxlength="60" value="${esc(group||(homework?"孩子一":"我的题库"))}"></label>
 ${names.length?`<select aria-label="选择已有名称" id="existing"><option value="">选择已有${groupLabel}</option>${opts(names,"")}</select>`:""}
 <div class="row">${file("拍摄一页","shoot",'accept="image/*" capture="environment"')}
 ${file("相册多选","pages",'accept="image/*" multiple')}
 ${file("选文档","docs",'accept=".docx,.xlsx,.pdf,.txt,.jsonl" multiple')}</div>
 <small>可继续拍下一页。每个文件最多 20 MB，PDF 最多 25 页。支持 PDF、DOCX、XLSX、TXT${homework?"":"、JSONL"}。表格前三列依次为题干、答案、标签。</small>
 <p id="batchProgress" role="status"></p>
 <small>按行首题号拆分。请核对数字和公式，取消勾选多余内容。跨页题可复制文字合并。文档只提取文字，扫描件保留整页图。</small>
 <div id="batchList"></div><div class="row">${btn("保存所选","commit","","primary")}${btn("返回","list")}</div></section>`;
}
function appendDrafts(items,before=null){
 const list=$("batchList");
 if(list.childElementCount+items.length>120)throw Error("一次最多预览 120 题，请先保存或拆分文件。");
 for(const item of items){
  const card=document.createElement("article");
  card.source=item;
  card.innerHTML=`<label class="check"><input type="checkbox" checked>收录此题</label>
   ${picture(item,"thumb")}<label>题干<textarea>${esc(item.text)}</textarea></label>
   <label>标签<input class="tags" value="${esc(item.tags||suggest(item.text))}"></label>
   ${homework?`<label>错因<select>${opts(causes,causes[0])}</select></label>`:""}
   <details ${item.answer?"open":""}><summary>参考答案</summary><textarea class="answer">${esc(item.answer||"")}</textarea></details>
   <button type="button">按光标拆开</button>`;
  card.querySelector("button").onclick=()=>run(()=>{
   const input=card.querySelector("textarea");
   const left=input.value.slice(0,input.selectionStart).trim();
   const right=input.value.slice(input.selectionStart).trim();
   if(!left||!right)throw Error("请先在题干中点一下要拆开的位置。");
   appendDrafts([{text:right,photo:item.photo}],card.nextSibling);
   input.value=left;
  });
  list.insertBefore(card,before);
 }
}
async function scanPage(image,progress,append){
 const text=await recognize(image,progress,true);
 const items=sections(text||"");
 if(!items.length)items.push({text:""});
 append(items.map(item=>({...item,photo:image})));
}
async function readBatch(files){
 const progress=$("batchProgress");
 const errors=[];
 let imageBytes=0;
 for(const card of $("batchList").children)imageBytes+=card.source.photo?.length||0;
 function append(items){
  if(items.reduce((n,item)=>n+item.text.length,0)>300000)throw Error("文字较多，请分批处理。");
  if(!items.length)throw Error("没有读到题干，请检查文件。");
  for(const item of items)imageBytes+=item.photo?.length||0;
  if(imageBytes>45000000)throw Error("本批照片较多，请先保存，再分批处理。");
  appendDrafts(items);
 }
 for(const f of files){
  progress.textContent="正在读取 "+f.name;
  try{
   if(f.size>20*1024*1024)throw Error("文件超过 20 MB。");
   const ext=f.name.split(".").pop().toLowerCase();
   if(f.type.startsWith("image/")||/^(jpe?g|png|webp|heic)$/.test(ext))await scanPage(await photo(f,true),progress,append);
   else if(ext==="pdf")await pdfPages(f,progress,append);
   else if(["docx","xlsx"].includes(ext))append(await office(f,ext==="docx"));
   else if(ext==="txt")append(sections(await f.text()));
   else if(!homework&&ext==="jsonl")append((await f.text()).split(/\r?\n/).filter(l=>l.trim()).map(line=>{
    const r=JSON.parse(line);
    if(typeof r.body!=="string"||!r.body.trim())throw Error("请使用电脑知库导出的 JSONL。");
    return {text:r.body,tags:r.tags,answer:r.answer};
   }));
   else throw Error("请选择支持的格式。");
  }catch(e){errors.push(f.name+"："+(/[\u4e00-\u9fff]/.test(e.message)?e.message:"读取失败，请联网重试，或另存为无密码文件。已显示的题目可单独保存。"))}
 }
 const cards=Array.from($("batchList").children);
 const blank=cards.filter(card=>!card.querySelector("textarea").value.trim()).length;
 progress.textContent="待核对 "+cards.length+" 题。"+(blank?blank+" 页未识别出文字，已保留照片。请手动补充，或到备份页准备离线识别后重试。":"")+errors.join(" ");
}
async function commitBatch(){
 const name=$("name").value.trim();
 if(!name)throw Error("请填写"+groupLabel+"名称。");
 const batch=[];
 for(const card of $("batchList").children){
  if(!card.querySelector("input").checked)continue;
  const text=card.querySelector("textarea").value.trim();
  const photo=card.source.photo||"";
  if(!text&&!photo)throw Error("请填写空白题干或取消勾选。");
  batch.push({id:Date.now()+"-"+Math.random().toString(36).slice(2),rev:1,group:name,text,photo,
   cause:homework?card.querySelector("select").value:"",tags:card.querySelector(".tags").value.trim(),
   answer:card.querySelector(".answer").value.trim(),created:Date.now(),due:0});
 }
 if(!batch.length)throw Error("请先添加并勾选题目。");
 await transaction(store=>batch.forEach(r=>store.add(r)));
 await refresh();
 group=name;query=filter="";page="list";render();message("已保存 "+batch.length+" 题。");
}

function exportBank(){
 const items=rows.filter(r=>r.group===$("transferGroup").value);
 if(!items.length||items.some(r=>!r.text.trim()))throw Error("请先录入题目，并为每道照片题补充题干。");
 download(items.map(r=>JSON.stringify({title:r.text.slice(0,40),body:r.text,tags:r.tags,answer:r.answer})).join("\n"),"jsonl");
}
function fromDesktop(data){
 if(!homework||data.schema!==1||!Array.isArray(data.records)||!Array.isArray(data.children))throw Error("请选择电脑错题本备份。");
 const names=new Map(data.children.map(c=>[c.id,c.name]));
 const labels={unknown:0,start:1,concept:2,method:3,calculation:4,modeling:5};
 return {mode,version:1,rows:data.records.map(r=>({
  id:r.id,group:names.get(r.childId),text:r.stem,answer:r.answer||"",photo:r.photo,
  tags:[...new Set([r.subject,r.unit,r.customTopic,...(r.tags||[])].filter(Boolean))].join(" "),
  cause:causes[labels[r.cause]]||causes[0],created:r.created,due:0,rev:1
 }))};
}
