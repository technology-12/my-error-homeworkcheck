"use strict";
function sections(text){
 const lines=text.replace(/\r/g,"").trim().split(/\n(?=\s*(?:第\s*\d+\s*题|[0-9０-９]{1,3}\s*[、．)）]|[0-9０-９]{1,3}\s*\.(?!\d)))/);
 if(lines.length>1&&!/^(第\s*\d+\s*题|[0-9０-９]{1,3}\s*[、．)）.])/.test(lines[0])){
  const heading=lines.shift();
  lines[0]=heading+"\n"+lines[0];
 }
 return lines.filter(s=>s.trim()).map(s=>{
  const parts=s.split(/\n\s*(?:参考答案|答案)\s*[:：]/);
  return {text:parts.shift().trim(),answer:parts.join("\n").trim()};
 });
}

async function office(file,word){
 if(!window.fflate)throw Error("请联网刷新后重试。");
 let total=0;
 const files=fflate.unzipSync(new Uint8Array(await file.arrayBuffer()),{filter(entry){
  if(!(word?entry.name==="word/document.xml":/^xl\/(sharedStrings|worksheets\/sheet\d+)\.xml$/.test(entry.name)))return false;
  total+=entry.originalSize;
  if(total>12000000)throw Error("文档展开后过大，请分成小文件。");
  return true;
 }});
 function xml(path){
  const doc=new DOMParser().parseFromString(fflate.strFromU8(files[path]),"application/xml");
  if(doc.querySelector("parsererror")||doc.doctype)throw Error("文档格式不支持，请重新另存。");
  return doc;
 }
 const nodes=(parent,tag)=>Array.from(parent.getElementsByTagNameNS("*",tag));
 const content=parent=>nodes(parent,"t").map(n=>n.textContent).join("");
 if(word)return sections(nodes(xml("word/document.xml"),"p").map(content).join("\n"));
 const key="xl/sharedStrings.xml";
 const strings=files[key]?nodes(xml(key),"si").map(content):[];
 const result=[];
 for(const path of Object.keys(files).filter(k=>k!==key)){
  let columns;
  for(const row of nodes(xml(path),"row")){
   const cells={};
   for(const cell of nodes(row,"c")){
    const type=cell.getAttribute("t");
    const value=nodes(cell,"v")[0]?.textContent||"";
    cells[cell.getAttribute("r").replace(/\d/g,"")]=type==="s"?strings[value]:type==="inlineStr"?content(cell):value;
   }
   if(!columns){
    const find=re=>Object.keys(cells).find(k=>re.test(cells[k]?.trim()));
    const text=find(/^(题干|问题|题目|body|text)$/i);
    if(text){
     columns={text,answer:find(/^(参考答案|答案|answer)$/i),tags:find(/^(标签|知识点|tags)$/i)};
     continue;
    }
    columns={text:"A",answer:"B",tags:"C"};
   }
   if(cells[columns.text])result.push({text:cells[columns.text],answer:cells[columns.answer],tags:cells[columns.tags]});
  }
 }
 return result;
}

async function pdfPages(file,progress,append){
 const pdf=await import("./vendor/pdf.min.mjs");
 pdf.GlobalWorkerOptions.workerSrc=new URL("./vendor/pdf.worker.min.mjs",location.href).href;
 const job=pdf.getDocument({data:new Uint8Array(await file.arrayBuffer()),isEvalSupported:false,enableXfa:false});
 try{
  const doc=await job.promise;
  if(doc.numPages>25)throw Error("PDF 超过 25 页，请分批导入。");
  for(let i=1;i<=doc.numPages;i++){
   progress.textContent=`正在读取第 ${i} / ${doc.numPages} 页`;
   const page=await doc.getPage(i);
   const {items}=await page.getTextContent();
   const text=items.map(t=>t.str+(t.hasEOL?"\n":"")).join("").trim();
   if(text.length>5)append(sections(text));
   else{
    const size=page.getViewport({scale:1});
    const viewport=page.getViewport({scale:1800/Math.max(size.width,size.height)});
    const canvas=document.createElement("canvas");
    canvas.width=viewport.width;
    canvas.height=viewport.height;
    await page.render({canvasContext:canvas.getContext("2d"),viewport}).promise;
    const image=canvas.toDataURL("image/jpeg",.87);
    if(!image.startsWith("data:image/jpeg"))throw Error("页面过大，请分批处理。");
    await scanPage(image,progress,append);
   }
   page.cleanup();
  }
 }finally{await job.destroy()}
}
