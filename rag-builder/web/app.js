"use strict";

const $ = id => document.getElementById(id);
const main = $("main"), modal = $("modal"), toast = $("toast");
const state = { view:"home", library:"", detail:null, libraries:[], engine:{}, host:false, tab:"files",
  items:[], total:0, offset:0, issue:"", similar:"", searchMode:"", feature:"", visualSearch:false, answered:false, review:false, document:"", query:"", busy:false, uploads:[], auto:true };
let toastTimer, readVersion = 0, requestVersion = 0;
const issues = {missing:"缺少答案", empty:"正文为空", untagged:"缺少标签", duplicates:"重复题组", figure_review:"配图待核对", illustrated:"已确认配图"};
const scanQueue = [];
let scanName="";
let curriculum=[];
const selection=new Map();
const pendingUploads = new Map();
const modes = { auto:"自动整理", questions:"按题目拆分", text:"按章节和段落", qa:"问答资料" };
const statuses = {pending:"待构建",queued:"等待处理",running:"处理中",paused:"已暂停",ready:"已构建",review:"待校对",error:"处理失败"};
const formats = /\.(pdf|docx|xlsx|txt|md|csv|json|jsonl|jpg|jpeg|png|webp|bmp|tif|tiff|heic|heif)$/i;
const esc = value => String(value ?? "").replace(/[&<>"']/g,ch=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[ch]);
const button = (label,action,id="",kind="secondary") => `<button type="button" class="button ${kind}" data-action="${action}" data-id="${esc(id)}">${esc(label)}</button>`;
const tag = (label,kind="") => `<span class="badge ${kind}">${esc(label)}</span>`;
const bytes = value => value < 1024 ? value+" B" : value < 1024*1024 ? (value/1024).toFixed(0)+" KB" : value < 1024**3 ? (value/1024**2).toFixed(1)+" MB" : (value/1024**3).toFixed(1)+" GB";
const formatDate = value => new Date(value*1000).toLocaleDateString("zh-CN");

async function api(path, options={}) {
  const result = await fetch(path, {cache:"no-store",...options});
  const data = await result.json().catch(()=>({error:"服务没有返回可用结果。"}));
  if (!result.ok) throw new Error(data.error || "请求未完成。");
  return data;
}
function post(path,body={}) {
  return api(path,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
}
function showToast(text) {
  (modal.open ? modal : document.body).append(toast);
  clearTimeout(toastTimer); toast.textContent=text; toast.hidden=false;
  toastTimer=setTimeout(()=>toast.hidden=true,4200);
}
function pageHead(title,description,actions="") {
  return `<div class="page-head"><div><h1>${esc(title)}</h1><p>${esc(description)}</p></div><div class="actions">${actions}</div></div>`;
}
function empty(title,description,action="") {
  return `<div class="empty"><h3>${esc(title)}</h3><p>${esc(description)}</p>${action}</div>`;
}
function dialog(title,body) {
  document.body.append(toast);
  if (modal.open) modal.close();
  modal.innerHTML=`<div class="dialog-head"><h2 id="modal-title">${esc(title)}</h2>${button("关闭","close","","quiet")}</div>${body}`;
  modal.showModal();
}
modal.addEventListener("close",()=>document.body.append(toast));
function navState() {
  document.querySelectorAll(".sidebar nav button").forEach(node=>node.classList.toggle("nav-current",
    node.dataset.action === (state.view==="library" ? "home" : state.view)));
  $("crumb").textContent=state.view==="library" ? state.detail?.name || "知识库" :
    ({home:"我的知识库",tasks:"构建任务",settings:"数据与设置"})[state.view];
  $("engine-indicator").textContent=state.engine.mode==="hybrid" ? "语义检索" : "本地关键词";
  $("connect-phone").hidden=!state.host;
}
function renderHome() {
  const total = state.libraries.reduce((sum,r)=>sum+r.items,0);
  return `<section class="hero"><div><h1>把手边的资料，<br>留成自己的知识库。</h1>
      <p>拍照或导入已有试卷、教材和笔记，电脑自动整理，想找哪道题时就能直接搜索。</p>
      <div class="actions">${button("＋ 新建知识库","new","","primary")}${state.host ? button("从手机添加资料","pair") : ""}</div></div>
      <div class="hero-art" aria-hidden="true"><div class="paper-shape"><i></i><i></i><i></i><i></i></div><div class="paper-shape"><i></i><i></i><i></i><i></i></div></div></section>
    <div class="section-head"><h2>我的知识库</h2><span>${state.libraries.length} 个知识库 · ${total} 条内容</span></div>
    ${state.libraries.length ? `<div class="library-grid">${state.libraries.map(row=>`
      <button class="card library-card" data-action="open" data-id="${esc(row.id)}"><span class="library-icon">▤</span>
        <h3>${esc(row.name)}</h3><p>${modes[row.mode]} · ${row.files} 份资料 · ${row.items} 条内容</p>
        <div class="actions">${tag(row.jobs ? "处理中" : row.review ? "待校对 "+row.review : "已保存",row.jobs?"pill-blue":row.review?"pill-warn":"pill-success")}<span class="muted">打开 →</span></div></button>`).join("")}</div>`
      : empty("建立你的第一个知识库","可以先用一份试卷试试，也可以从示例开始。",button("创建示例库","demo"))}`;
}
function stat(label,value) { return `<div class="stat"><span>${esc(label)}</span><strong>${value}</strong></div>`; }
function documentRow(row) {
  const running = ["running","queued"].includes(row.status);
  const actions = running ? button("暂停","job",row.id+"/pause","quiet") :
    ["paused","error","pending"].includes(row.status) ? button(row.status==="error"?"重试":"开始","job",row.id+"/resume","quiet") : "";
  return `<div class="row"><div class="row-main"><strong><a href="/api/files/${row.id}" target="_blank" rel="noopener">${esc(row.name)}</a></strong>
    <p>${bytes(row.size)} · ${row.items} 条内容${row.page ? " · 已处理 "+row.page+" 页" : ""}${row.error ? " · "+esc(row.error) : ""}</p></div>
    ${tag(statuses[row.status] || row.status,row.status==="ready"?"pill-success":row.status==="review"||row.status==="error"?"pill-warn":"pill-blue")}
    <div class="actions">${row.items && ["ready","review"].includes(row.status) ? button("内容","document-items",row.id,"quiet") : ""}${actions}${button("删除","delete-document",row.id,"quiet danger")}</div></div>`;
}
function uploadMarkup() {
  return `<div class="dropzone" id="dropzone"><h3>添加学习资料</h3><p class="muted">支持试卷照片、PDF、Word、Excel、文本和结构化题库</p>
    <div class="actions">${button("拍照","camera","","primary")}${button("连续拍摄","scan")}${button("选择文件","files")}${state.host?button("选择文件夹","folder"):""}</div>
    <label class="check"><input id="auto-build" type="checkbox" ${state.auto?"checked":""}>上传后自动构建</label>
    ${state.uploads.some(row=>row.failed && row.file) ? button("重试失败文件","retry-upload") : ""}
    <div class="upload-status" id="upload-status">${state.uploads.map(row=>`<div class="row"><div class="row-main"><strong>${esc(row.name)}</strong><p>${esc(row.message)}</p></div>${row.failed ? tag(row.file?"待重试":"请重新选择","pill-warn") : ""}</div>`).join("")}</div></div>`;
}
function figureUrl(row, pic) {
  return `/api/figures/${row.id}/${pic.slot}?v=${pic.sha}`;
}
function figureStrip(row, print=false) {
  const pending=row.visual?.startsWith("?");
  if(print && pending)return "<p>配图待核对，请对照原页。</p>";
  return (pending ? tag("配图待核对","pill-warn") : "")+
    (row.figures || []).map(pic=>`<img class="question-picture" ${print?"":'loading="lazy"'} src="${figureUrl(row,pic)}" alt="第 ${pic.page} 页配图">`).join("");
}
function renderCard(row,search=false) {
  return `<article class="card content-card"><div class="card-top"><span class="muted">${esc(row.source)} · 第 ${row.page} 页</span>${row.reason?tag("待校对","pill-warn"):tag("已录入","pill-success")}</div>
    ${search ? '<span class="match">'+esc(row.matched.join(" · "))+'</span>' : ""}
    <label class="pick"><input type="checkbox" data-pick="${row.id}" ${selection.has(row.id)?"checked":""}>${esc(row.title)}</label><p class="excerpt">${esc(row.body || "请对照原文件补充内容。")}</p>
    ${figureStrip(row)}
    ${row.caption?`<p class="excerpt">图示 · ${esc(row.caption)}</p>`:""}
    ${row.tags ? tag(row.tags) : ""}${row.answer ? "<span class='muted'>含参考答案</span>" : ""}
    ${row.reason ? '<p class="muted">'+esc(row.reason)+'</p>' : ""}
    <div class="actions">${button(search?"查看匹配内容":"查看与校对","edit",row.id,"secondary")}${row.body || row.figures?.length ? button("找同类题","similar",row.id,"quiet") : ""}</div></article>`;
}
function topicOptions() {
  const groups=new Map();
  for(const row of curriculum){
    const group=row.subject+" · "+row.book;
    if(!groups.has(group))groups.set(group,[]);
    const value=[row.subject,row.book,row.label].join(" / ");
    groups.get(group).push(`<option value="${esc(value)}">${esc(row.label)}</option>`);
  }
  return `<select aria-label="高中理科知识点" class="topic"><option value="">按学科和册次选择知识点</option>
    ${Array.from(groups,([group,options])=>`<optgroup label="${esc(group)}">${options.join("")}</optgroup>`).join("")}</select>`;
}
function selectionBar(){
  return `<div class="actions selection" id="selection" ${selection.size?"":"hidden"}>
    <strong>已选 ${selection.size} 道</strong>${button("加标签","batch-tag")}
    ${button("合并","merge")}${button("生成练习卷","paper","","primary")}${button("清空","clear-picks","","quiet")}</div>`;
}
function updateSelection(){
  const bar=$("selection");
  if(bar)bar.outerHTML=selectionBar();
}
function paper(){
  const rows=Array.from(selection.values());
  dialog("练习卷预览",`<div class="actions panel">${button("打印 / 另存为 PDF","print","","primary")}
    <label class="check"><input type="checkbox" id="print-answers" checked>附答案页</label></div>
    <p class="notice">练习卷附已确认的配图。请先核对图片中是否含答案或学生笔迹。</p><div class="paper"><h2>${esc(state.detail.name)} · 练习卷</h2>
    <p>姓名 __________　 日期 __________</p>
    ${rows.map((row,n)=>`<section><strong>${n+1}.</strong> ${esc(row.body)}${figureStrip(row,true)}<div class="space"></div></section>`).join("")}
    <div id="key-page"><h2>参考答案与出处</h2>
    ${rows.map((row,n)=>`<section><strong>${n+1}.</strong> ${esc(row.answer || "原资料未附答案")}
      <p class="muted">${esc(row.source)} · 第 ${row.page} 页 ${row.reason?" · 待核对":""}</p></section>`).join("")}</div></div>`);
}
async function organize(action,rows,extra={}){
  const items=rows.map(({id,updated})=>({id,updated}));
  await post("/api/libraries/"+state.library+"/organize",{action,items,...extra});
  modal.close();
  selection.clear();
  await refresh(false);
  if(state.tab==="search")await search(state.query);
  else await loadItems();
  showToast("已更新题目和检索索引。");
}
function renderItemArea() {
  const filters = Object.entries(issues).map(([id,label])=>
    `<option value="${id}" ${state.issue===id?"selected":""}>${label}</option>`).join("");
  return `<div class="actions panel">${button(state.review?"显示全部":"仅待校对","toggle-review")}
    <select class="compact" id="issue" aria-label="按问题筛选"><option value="">全部类型</option>${filters}</select>
    ${state.document ? button("返回全部资料","clear-document") : ""}<span class="muted">共 ${state.total} 条</span></div>
    ${state.items.length ? `<div class="card-grid">${state.items.map(row=>renderCard(row)).join("")}</div>` : empty("没有内容","添加资料并完成构建后，可以在这里预览和校对。")}
    ${state.total>state.offset+state.items.length || state.offset ? `<div class="actions panel">${state.offset?button("上一页","prev-items"):""}${state.total>state.offset+state.items.length?button("下一页","next-items"):""}</div>`:""}`;
}
function renderSearch() {
  const captions = {
    keyword:"本次使用关键词检索",
    hybrid:"本次使用关键词与本地语义检索",
    fallback:"语义计算未完成，本次使用关键词检索"
  };
  const sources = state.detail.documents.map(doc=>
    `<option value="${doc.id}" ${state.document===doc.id?"selected":""}>${esc(doc.name)}</option>`).join("");
  return `<section class="card panel"><h2>${state.similar?"查找同类题":"搜索知识库"}</h2>
    <form id="search-form">
      <div class="searchbar"><input name="query" value="${esc(state.query)}" placeholder="输入知识点或题干" ${state.feature?"":"required"} maxlength="1000">
      <button class="button primary">搜索</button></div>
      <div class="actions panel">${button("拍照 / 图片搜题","photo-search")}
        <select class="compact" name="source" aria-label="选择来源"><option value="">全部资料</option>${sources}</select>
        <label class="check"><input type="checkbox" name="answered" ${state.answered?"checked":""}>仅含答案</label>
      </div>
    </form>
    ${state.feature ? button("移除搜索图片","clear-picture","","quiet") : ""}
    <p class="muted">${state.visualSearch?"已比较本地图片轮廓，外观相似的题目可能考点不同。":captions[state.searchMode] || "可拍摄单题或单独的图形，支持纯图片搜索。"}
    ${state.similar?" · 已排除原题及相同图文":""}</p></section>
    ${state.query || state.visualSearch ? (state.items.length?`<div class="card-grid">${state.items.map(row=>renderCard(row,true)).join("")}</div>`:empty("未找到匹配内容","试试缩短题干、换一个知识点或放宽筛选条件。")):""}`;
}
function qualityReport(stats) {
  const counts = {figure_review:stats.figure_review, illustrated:stats.illustrated, empty:stats.empty_body, missing:stats.missing_answers, duplicates:stats.duplicates, untagged:stats.untagged};
  return Object.entries(counts).map(([id,count])=>`<div class="row">
    <div class="row-main"><strong>${issues[id]}</strong>
      ${id==="figure_review"?"<p>打开题目，保留本题配图或从原页框选。核对前同文题分别保留。</p>":""}
      ${id==="duplicates"?"<p>统计多出的条目，查看时会列出每组的全部来源。</p>":""}
      ${id==="missing"?"<p>教材段落和讲义也可能包含在内。</p>":""}</div>
    ${count?button("查看 "+count+" 条","issue",id,"quiet"):tag("0 条","pill-success")}</div>`).join("");
}
function renderLibrary() {
  const detail=state.detail;
  if (!detail) return "<div class='loading'>正在打开知识库…</div>";
  const stats=detail.stats;
  return pageHead(detail.name,modes[detail.mode]+" · 最近建立于 "+formatDate(detail.created),
    button("返回","home","","quiet")+button("重命名","rename","","quiet")+button("开始构建","build","","primary")+
    `<a class="button secondary" href="/api/libraries/${detail.id}/export">导出备份</a>`)+
    `<div class="stats">${stat("原始资料",detail.documents.length)}${stat("已建立索引",stats.indexed)}${stat("待校对",stats.review)}${stat("重复候选",stats.duplicates)}</div>
    <div class="tabs" role="tablist" aria-label="知识库功能">${Object.entries({files:"资料与任务",items:"内容校对",search:"知识检索"}).map(([key,label])=>`<button role="tab" aria-selected="${key===state.tab}" class="${key===state.tab?"active":""}" data-action="tab" data-id="${key}">${label}</button>`).join("")}</div>
    ${state.tab==="files" ? `<section class="card panel">${uploadMarkup()}</section><section class="card panel"><div class="section-head"><h2>资料与构建状态</h2><span>${stats.semantic} 条语义向量</span></div>
      ${detail.documents.length ? detail.documents.map(documentRow).join("") : empty("还没有资料","拍摄一张试卷或从电脑导入文件即可开始。")}</section>
      <section class="card panel"><h2>构建质量</h2>${qualityReport(stats)}<div class="row"><div class="row-main"><strong>识别待校对</strong><p>拍照识别可能存在公式、配图或拆题边界问题。</p></div>${button("查看","review-page","","quiet")}</div></section>
        <div class="actions"><a class="button secondary" href="/api/libraries/${detail.id}/jsonl">导出结构化题库</a>
        ${state.host ? button("删除知识库","delete-library",detail.id,"quiet danger"):""}</div>` :
      (detail.documents.some(d=>!["ready","review"].includes(d.status)) ?
        `<div class="notice">这里只显示已完成处理的资料。请等待答案匹配完成，或在资料与任务中检查进度。
        ${button("刷新内容","reload-content","","quiet")}</div>` : "")+selectionBar()+(state.tab==="items" ? renderItemArea() : renderSearch())}`;
}
function renderTasks() {
  return pageHead("构建任务","打开任意知识库可以查看任务进度、暂停或重试。")+
    (state.libraries.length ? `<section class="card panel">${state.libraries.map(row=>`<div class="row"><div class="row-main"><strong>${esc(row.name)}</strong><p>${row.files} 份资料 · ${row.items} 条内容 · 待校对 ${row.review}</p></div>${tag(row.jobs?row.jobs+" 项任务":"暂无进行中",row.jobs?"pill-blue":"") }${button("查看","open",row.id,"quiet")}</div>`).join("")}</section>` : empty("暂无构建任务","先建立一个知识库并上传资料。",button("新建","new","","primary")));
}
function renderSettings() {
  const budget=state.engine.visionBudget;
  return pageHead("数据与设置","管理本地检索引擎、手机连接和知识库备份。")+
    `<div class="settings-grid"><section class="card"><h2>本地检索</h2><p>${state.engine.mode==="hybrid"?"本机 BGE 中文模型已就绪。新资料自动建立向量索引，搜索时同时匹配关键词和语义。":"关键词索引已经可用。准备免费的本地 BGE 模型后，可增加语义搜索；独立版已内置推理组件，首次使用需联网下载约 95 MB 的模型。"}</p>
        ${state.engine.message ? `<div class="notice">${esc(state.engine.message)}</div>`:""}
        ${state.host ? button(state.engine.state==="preparing"||state.engine.reindexing?"查看进度":"准备 / 补齐语义索引","model","","primary"):""}</section>
      <section class="card"><h2>本地资料处理</h2><p>${state.engine.rapid?"内置 RapidOCR 中文离线识别，未读出文字时尝试 Windows 系统 OCR。请核对手写、公式和图示。":state.engine.vision?"已启用 Apple Vision 离线识别，支持照片和扫描 PDF。复杂公式、手写和图示请对照原件校对。":state.engine.ocr?"当前提供本地图片文字识别入口。复杂公式和图示需对照原文校对。":"当前设备未准备图片 OCR；可导入文字资料并手动校对。"}</p><p>可用磁盘空间 ${bytes(state.engine.free_bytes||0)}</p>
        ${state.engine.advanced_ocr?.message ? `<div class="notice">${esc(state.engine.advanced_ocr.message)}</div>` : ""}
        ${state.host && !state.engine.vision && !state.engine.advanced_ocr?.ready ? button("精细公式识别（实验）","ocr-model"):""}</section>
      ${budget?`<section class="card"><h2>可选 AI 读图</h2>
      <p>${budget.configured?"已配置 DeepSeek":"在电脑设置 DEEPSEEK_API_KEY 或在工程根目录配置 key.md"}。导入和搜题均在本机处理。只有在电脑校对时点「AI 读图」并确认，才会联网。</p>
      <form id="figure-budget"><label class="field">每日请求上限（0 关闭）<input name="daily" type="number" min="0" max="200" required value="${budget.daily}"></label>
      <p>今日已尝试 ${budget.used} 次。失败也计次，缓存命中免费。实际费用按模型用量结算。</p>
      <button class="button secondary">保存额度</button></form></section>`:""}
      <section class="card"><h2>手机连接</h2><p>通过同一家庭网络扫码连接。电脑关闭服务后手机暂时无法访问。</p>${state.host?button("连接手机","pair")+button("撤销手机配对","revoke","","quiet"):""}</section>
      <section class="card"><h2>备份恢复</h2><p>在知识库详情中可以导出完整资料与结构化内容。恢复备份会新增一个知识库。</p>${state.host?button("恢复备份","restore")+button("回收站与自动备份","history"):"请在电脑端恢复。"}</section></div>`;
}
function render() {
  navState();
  main.innerHTML=state.view==="library"?renderLibrary():state.view==="tasks"?renderTasks():state.view==="settings"?renderSettings():renderHome();
}
async function snapshot() {
  const version=++readVersion;
  const result=await api("/api/libraries");
  const detail=state.view==="library" && state.library ? await api("/api/libraries/"+state.library) : null;
  if(version!==readVersion) return false;
  state.libraries=result.libraries; state.engine=result.engine; state.detail=detail; return true;
}
async function refresh(renderPage=true) {
  if(await snapshot() && renderPage) render();
}
async function openLibrary(id) {
  selection.clear();
  state.view="library"; state.library=id; state.tab="files"; state.detail=null; state.query="";state.items=[];state.document="";state.review=false;state.offset=0;state.uploads=pendingUploads.get(id) || [];
  state.issue=""; state.similar=""; state.searchMode="";state.feature="";state.visualSearch=false; state.answered=false;
  render(); await refresh();
}
async function loadItems() {
  const library=state.library;
  const version=++requestVersion;
  const params=new URLSearchParams({complete:"1",issue:state.issue,offset:String(state.offset),review:state.review?"1":"0",document:state.document});
  const data=await api("/api/libraries/"+library+"/items?"+params);
  if(state.library!==library || state.tab!=="items" || version!==requestVersion)return;
  if(!data.items.length && state.offset){
    state.offset=Math.max(0,state.offset-40);
    return loadItems();
  }
  state.items=data.items;state.total=data.total;render();
}
async function search(query,similar="",feature=similar?"":state.feature) {
  const library=state.library;
  const version=++requestVersion;
  const params=new URLSearchParams({complete:"1",q:similar?"":query,similar,answered:state.answered?"1":"0",document:state.document});
  const path="/api/libraries/"+library+"/search";
  const result=feature ? await post(path,{query,feature,document:state.document,answered:state.answered}) : await api(path+"?"+params);
  if(state.library!==library || state.tab!=="search" || version!==requestVersion)return;
  state.query=query;
  state.similar=similar;
  state.items=result.items;
  state.searchMode=result.mode;
  state.feature=feature;
  state.visualSearch=result.visualSearch;
  render();
}
function openNew() {
  dialog("新建知识库",`<form id="new-form"><label class="field">知识库名称<input name="name" placeholder="例如：高中物理题库" required maxlength="80" autofocus></label>
    <label class="field">整理方式 <small>建议自动判断</small><select name="mode">${Object.entries(modes).map(([key,label])=>`<option value="${key}">${label}</option>`).join("")}</select></label><div class="actions"><button class="button primary">创建知识库</button></div></form>`);
}
async function pair() {
  if(!state.host)return;
  const target=state.view==="library" ? state.library : "";
  const data=await post("/api/pair-code"+(target?"?library="+target:""));
  if(!data.urls.length){dialog("手机连接","<p>未检测到本机网络地址。请连接家庭 Wi-Fi 后重试。</p>");return;}
  dialog("连接手机",`<p class="muted">手机和电脑连接同一 Wi-Fi。扫描下方二维码即可打开${target?esc(state.detail.name):"知识库首页"}，配对码 10 分钟有效。</p>
    <label class="field">本机网络地址<select id="pair-address">${data.urls.map(url=>`<option value="${esc(url)}">${esc(new URL(url).host)}</option>`).join("")}</select></label>
    <canvas class="qr" id="pair-qr"></canvas><div class="url" id="pair-url"></div>`);
  const paint=()=>{const url=$("pair-address").value;PairQR.draw($("pair-qr"),url);$("pair-url").textContent=url;};
  $("pair-address").addEventListener("change",paint); paint();
}
function editDialog(id) {
  const row=state.items.find(item=>item.id===id);
  if(!row)return;
  const image=/\.(png|jpe?g|webp|bmp|tiff?|heic|heif)$/i.test(row.source);
  const answerPage=/第 (\d+) 页/.exec(row.reason)?.[1];
  const compare=answerPage && /\.pdf$/i.test(row.source) && Number(answerPage)!==row.page;
  dialog("查看与校对",`<p class="muted">${esc(row.source)} · 第 ${row.page} 页　<a href="/api/files/${row.document}#page=${row.page}" target="_blank" rel="noopener">打开原始文件</a></p>
    ${/\.pdf$/i.test(row.source)?`<a href="/api/files/${row.document}?page=${row.page}" target="_blank" rel="noopener"><img class="photo" src="/api/files/${row.document}?page=${row.page}" alt="原页预览，点击放大"></a>`:""}
    ${image?`<img class="photo" src="/api/files/${row.document}?page=${row.page}" alt="原始资料">`:""}
    ${row.reason?`<p class="notice warn">${esc(row.reason)}</p>`:""}
    <form id="edit-form" data-id="${row.id}"><label class="field">标题<input name="title" required maxlength="200" value="${esc(row.title)}"></label>
    <label class="field">正文（纯图片题可留空）<textarea name="body" maxlength="100000">${esc(row.body)}</textarea></label>
    <details class="figure-editor" ${row.visual?"open":""}><summary>本题配图与图形条件</summary>
      <div id="bound-pictures"></div>
      <div class="actions">
        ${image || /\.pdf$/i.test(row.source)?'<button id="crop-start" type="button" class="button secondary">从原页框选</button>':""}
        <button id="attach-picture" type="button" class="button secondary">补充图片</button>
        <input id="figure-file" hidden type="file" accept="image/*">
      </div>
      ${cropControls()}
      <label class="field">图形条件与考点<small>会加入文字检索。只填写题设或标记明确给出的条件。</small>
        <textarea name="caption" maxlength="1000" placeholder="例如 AB 垂直 BC，已知两条直角边，求斜边">${esc(row.caption)}</textarea></label>
      <label class="check"><input type="checkbox" name="figuresConfirmed" ${row.visual && !row.visual.startsWith("?")?"checked":""}>已核对配图，或确认本题无需配图</label>
    </details>
    ${row.body?button("在正文光标处拆分","split",row.id,"quiet"):""}
    ${compare?`<details><summary>对照第 ${answerPage} 页答案</summary>
      <img class="photo" loading="lazy" src="/api/files/${row.document}?page=${answerPage}" alt="答案页"></details>`:""}
    <label class="field">参考答案<textarea name="answer" maxlength="100000">${esc(row.answer)}</textarea></label>
    <label class="field">高中理科 · 人教版常用知识点${topicOptions()}</label>
    <label class="field">标签<input name="tags" maxlength="300" value="${esc(row.tags)}" placeholder="知识点、学科、章节"></label>
    <label class="check"><input name="confirmed" type="checkbox" ${row.reason?"":"checked"}>已核对原文</label><div class="actions"><button class="button primary">保存</button>${row.reason && state.tab==="items"?'<button class="button secondary" name="next">确认并校对下一条</button>':""}</div></form>`);
  setupFigures(row);
}

function cropControls() {
  return `<div id="crop-box" hidden>
        <p class="muted">依次点图中左上角和右下角。点错可重新选择。</p>
        <canvas id="figure-canvas"></canvas>
        <button type="button" id="keep-crop" class="button primary" disabled>保留选区</button><button type="button" class="button quiet" id="cancel-crop">取消框选</button>
      </div>`;
}

function setupFigures(row) {
  const form=$("edit-form");
  const list=$("bound-pictures");
  const confirmed=form.elements.figuresConfirmed;
  const photos=row.figures.map(pic=>({ref:{slot:pic.slot},src:figureUrl(row,pic),page:pic.page}));
  form.figureRefs=()=>photos.map(photo=>photo.ref);
  const initialConfirmation=confirmed.checked;
  form.illustrationsChanged=()=>initialConfirmation!==confirmed.checked ||
    photos.length!==row.figures.length || photos.some((pic,i)=>pic.ref.slot!==row.figures[i].slot);
  function drawList(){
    list.replaceChildren();
    photos.forEach((pic,index)=>{
      const block=document.createElement("div");
      const img=document.createElement("img");
      img.className="question-picture";
      img.src=pic.src;
      img.alt="配图 "+(index+1);
      const remove=document.createElement("button");
      remove.type="button";
      remove.textContent="移除配图";
      remove.className="button quiet danger";
      remove.onclick=()=>{
        photos.splice(index,1);
        confirmed.checked=false;
        drawList();
      };
      block.append(img,"第 "+pic.page+" 页",remove);
      if(state.host && pic.ref.slot!==undefined){
        const analyze=document.createElement("button");
        analyze.type="button";
        analyze.className="button secondary";
        analyze.textContent="AI 读图";
        analyze.onclick=async()=>{
          const budget=state.engine.visionBudget;
          if(!budget?.daily || !budget.configured)return showToast("请先到数据与设置配置密钥和每日读图额度。");
          if(form.elements.body.value!==row.body)return showToast("请先保存修改后的题干。");
          if(!confirm("将这一张已保存的配图与题干发送给 DeepSeek，最多请求 1 次。请先确认画面中没有个人信息。"))return;
          analyze.disabled=true;
          try{
            const result=await post("/api/figure-analysis",{id:row.id,slot:pic.ref.slot,updated:row.updated});
            if(!block.isConnected || !modal.open || form.elements.body.value!==row.body)return;
            const draft=document.createElement("p");
            draft.textContent=(result.cached?"已缓存 · ":"AI 草稿 · ")+result.description;
            const use=document.createElement("button");
            use.type="button";
            use.className="button secondary";
            use.textContent="核对后加入图形条件";
            use.onclick=()=>{
              const field=form.elements.caption;
              const next=[field.value,result.description].filter(Boolean).join("\n");
              if(next.length>1000)return showToast("请先精简图形条件。");
              field.value=next;
              use.remove();
              draft.remove();
            };
            block.append(draft,use);
          }catch(error){showToast(error.message);}
          finally{analyze.disabled=false;}
        };
        block.append(analyze);
      }
      list.append(block);
    });
  }
  function append(pic){
    if(photos.length>=12)return showToast("每题最多 12 张配图。");
    photos.push(pic);
    confirmed.checked=false;
    drawList();
  }
  drawList();
  const upload=$("figure-file");
  $("attach-picture").onclick=()=>upload.click();
  upload.onchange=async()=>{
    const file=upload.files[0];
    if(!file)return;
    upload.value="";
    if(file.size>25*1024**2)return showToast("请使用 25 MB 以内的照片。");
    const url=URL.createObjectURL(file);
    form.uploading=true;
    upload.disabled=true;
    try{
      const image=new Image();
      image.src=url;
      await image.decode();
      const canvas=document.createElement("canvas");
      const scale=Math.min(1,1600/Math.max(image.width,image.height));
      canvas.width=Math.max(1,Math.round(image.width*scale));
      canvas.height=Math.max(1,Math.round(image.height*scale));
      const ctx=canvas.getContext("2d");
      ctx.fillStyle="white";
      ctx.fillRect(0,0,canvas.width,canvas.height);
      ctx.drawImage(image,0,0,canvas.width,canvas.height);
      const src=canvas.toDataURL("image/jpeg",.9);
      if(form.isConnected)append({src,ref:{data:src.split(",")[1]},page:row.page});
    }catch{showToast("图片读取失败，请换用 JPG 或 PNG。");}
    finally{form.uploading=false;upload.disabled=false;URL.revokeObjectURL(url);}
  };
  setupCrop(modal.querySelector("img.photo"),(crop,coords)=>{
    append({src:crop.toDataURL("image/jpeg"),ref:{bounds:coords},page:row.page});
  });
}

function setupCrop(image,onCrop) {
  const start=$("crop-start");
  if(!start)return;
  const canvas=$("figure-canvas"), box=$("crop-box"), keep=$("keep-crop");
  const ctx=canvas.getContext("2d");
  $("cancel-crop").onclick=()=>{box.hidden=true;};
  let first=null,bounds=null;
  start.onclick=()=>{
    if(!image.naturalWidth)return showToast("请等待原页加载，或直接补充图片。");
    const scale=Math.min(1,1800/Math.max(image.naturalWidth,image.naturalHeight));
    canvas.width=Math.round(image.naturalWidth*scale);
    canvas.height=Math.round(image.naturalHeight*scale);
    ctx.drawImage(image,0,0,canvas.width,canvas.height);
    first=bounds=null;
    keep.disabled=true;
    box.hidden=false;
    box.scrollIntoView({block:"nearest"});
  };
  canvas.onclick=event=>{
    const rect=canvas.getBoundingClientRect();
    const x=Math.round((event.clientX-rect.left)*canvas.width/rect.width);
    const y=Math.round((event.clientY-rect.top)*canvas.height/rect.height);
    ctx.drawImage(image,0,0,canvas.width,canvas.height);
    ctx.strokeStyle="#1768d4";
    ctx.lineWidth=3*canvas.width/rect.width;
    keep.disabled=true;
    if(!first){
      first=[x,y];
      ctx.strokeRect(x,y,4,4);
      return;
    }
    const left=Math.min(first[0],x),top=Math.min(first[1],y);
    const w=Math.abs(x-first[0]),h=Math.abs(y-first[1]);
    first=null;
    if(w<12 || h<12)return showToast("选区太小，请重新点两个对角。");
    bounds=[left,top,left+w,top+h];
    ctx.strokeRect(left,top,w,h);
    keep.disabled=false;
  };
  keep.onclick=()=>{
    const crop=document.createElement("canvas");
    crop.width=bounds[2]-bounds[0];
    crop.height=bounds[3]-bounds[1];
    ctx.drawImage(image,0,0,canvas.width,canvas.height);
    crop.getContext("2d").drawImage(canvas,-bounds[0],-bounds[1]);
    const coords=bounds.map((n,i)=>Math.round(10000*n/(i%2?canvas.height:canvas.width)));
    onCrop(crop,coords);
    box.hidden=true;
  };
}
function showScans() {
  if(!modal.open)dialog("连续拍摄",'<div id="scan-list"></div>');
  const size=scanQueue.reduce((total,row)=>total+row.file.size,0);
  $("scan-list").innerHTML=`<label class="field">试卷名称<input id="scan-name" maxlength="100" value="${esc(scanName)}" placeholder="例如 高一物理月考"></label>
    <p class="muted">按顺序合成一份 PDF。答案页请勾选，电脑会按题号匹配。最多 50 页，合计 100 MB。</p>
    ${scanQueue.map((row,index)=>`<div class="row">
      <img class="thumb turn-${row.turn}" src="${row.url}" alt="第 ${index+1} 张">
      <div class="row-main">第 ${index+1} 页 · ${bytes(row.file.size)}
        <label class="check"><input type="checkbox" data-answer="${index}" ${row.answer?"checked":""}>答案页</label></div>
      <div class="actions">${index?button("上移","move-scan",index,"quiet"):""}${button("旋转","rotate-scan",index,"quiet")}${button("移除","remove-scan",index,"quiet danger")}</div></div>`).join("")}
    <div class="actions scan-controls">${button(scanQueue.length?"继续拍":"拍第一页","take-scan")}${button("从相册选","album")}
    ${scanQueue.length?button("合并 "+scanQueue.length+" 页 · "+bytes(size),"send-scans","","primary"):""}</div>
    ${scanQueue.length?button("分别上传原照片","separate-scans","","quiet"):""}`;
}
function scanFile() {
  const pages=scanQueue.map(row=>({size:row.file.size,turn:row.turn,answer:row.answer}));
  const title=scanName.trim() || "扫描试卷 "+new Date().toLocaleDateString("sv-SE");
  const file=new File([JSON.stringify(pages)+"\n",...scanQueue.map(row=>row.file)],title+".pdf");
  if(pages.length>50 || file.size>100*1024**2 || pages.some(p=>p.size>25*1024**2)){
    throw new Error("请分批扫描，每次最多 50 页、100 MB，单张最多 25 MB。");
  }
  return file;
}
document.addEventListener("input",event=>{
  if(event.target.id==="scan-name")scanName=event.target.value;
  if(event.target.dataset.answer!==undefined)scanQueue[Number(event.target.dataset.answer)].answer=event.target.checked;
});
modal.addEventListener("close",()=>{
  scanName="";
  for(const row of scanQueue.splice(0))URL.revokeObjectURL(row.url);
});
async function photoQuery(file) {
  if(file.size>25*1024*1024)throw new Error("请裁剪到单道题，图片需在 25 MB 以内。");
  state.busy=true;
  dialog("正在识别题目",'<p class="muted">电脑正在读取图片文字…</p>');
  const current=$("modal-title");
  try {
    const result=await api("/api/recognize",{method:"POST",body:file});
    if(!modal.open || current!==$("modal-title"))return;
    dialog("图片搜题",`<form id="photo-form"><p class="notice">${esc(result.warning)}</p>
      <img class="question-picture" id="query-photo" alt="本次搜索图片">
      <button type="button" class="button secondary" id="crop-start">框选要比较的图形</button>
      ${cropControls()}
      ${result.feature?`<label class="check"><input type="checkbox" name="feature" checked value="${result.feature}">同时比较图形轮廓</label>`:""}
      <label class="field">可修改题干，清空文字后仅按图搜索<textarea name="query" maxlength="1000">${esc(result.text.slice(0,1000))}</textarea></label>
      <button class="button primary">在库中搜索</button></form>`);
    const form=$("photo-form");
    const preview=$("query-photo");
    const src=URL.createObjectURL(file);
    const cropButton=$("crop-start");
    preview.onload=()=>URL.revokeObjectURL(src);
    preview.onerror=()=>{
      URL.revokeObjectURL(src);
      preview.hidden=cropButton.hidden=true;
    };
    preview.src=src;
    setupCrop(preview,async crop=>{
      const submit=form.querySelector("button:not([type])");
      submit.disabled=cropButton.disabled=true;
      try{
        const blob=await new Promise(resolve=>crop.toBlob(resolve,"image/jpeg",.94));
        const picture=await api("/api/recognize?shape=1",{method:"POST",body:blob});
        if(!form.isConnected || !modal.open)return;
        let field=form.elements.feature;
        if(!field){
          const label=document.createElement("label");
          label.className="check";
          label.innerHTML='<input type="checkbox" name="feature">同时比较图形轮廓';
          cropButton.after(label);
          field=form.elements.feature;
        }
        field.value=picture.feature;
        field.checked=true;
        preview.src=crop.toDataURL("image/jpeg");
        cropButton.hidden=true;
        form.querySelector(".notice").textContent="已选好图形，可保留或清空题干。";
      } catch(error){showToast(error.message);}
      finally{submit.disabled=cropButton.disabled=false;}
    });
  } catch(error) {
    if(current===$("modal-title"))modal.close();
    throw error;
  } finally {state.busy=false;}
}
function sendFile(library,row,index) {
  return new Promise((resolve,reject)=>{
    const xhr=new XMLHttpRequest();
    const params=new URLSearchParams({name:row.name,auto:row.auto?"1":"0"});
    if(row.scan)params.set("name",row.name.slice(0,-4));
    xhr.open("POST","/api/libraries/"+library+(row.scan?"/scan?":"/upload?")+params);
    xhr.timeout=180000;
    xhr.responseType="json";
    xhr.upload.onprogress=event=>{
      if(!event.lengthComputable)return;
      row.message="已发送 "+Math.round(100*event.loaded/event.total)+"%";
      const label=$("upload-status")?.children[index]?.querySelector("p");
      if(label)label.textContent=row.message;
    };
    xhr.onload=()=>{
      if(xhr.status===200 && xhr.response?.document)resolve(xhr.response);
      else reject(new Error(xhr.response?.error || "电脑未确认接收，请重试。"));
    };
    xhr.onerror=xhr.ontimeout=xhr.onabort=()=>reject(new Error("传输中断，请检查网络后重试。"));
    xhr.send(row.file);
  });
}
async function upload(files,retry=false,scan=false) {
  if(!state.library || state.busy || (!retry && !files.length))return;
  const library=state.library;
  const failed=state.uploads.filter(row=>row.failed && row.file);
  const incoming=Array.from(files,file=>({name:file.name,message:"等待上传",file,scan,auto:state.auto}));
  state.uploads=[...failed,...incoming];
  state.busy=true;
  ++readVersion;
  render();
  try {
    for(const [index,row] of state.uploads.entries()) {
      if(row.failed && !retry)continue;
      if(!formats.test(row.name) || !row.file.size || row.file.size>100*1024*1024){
        row.message="请检查格式，单个文件需非空且在 100 MB 以内";
        row.failed=true;
        row.file=null;
        continue;
      }
      row.message="正在上传…";
      row.failed=false;
      const line=$("upload-status").children[index];
      line.querySelector("p").textContent=row.message;
      line.querySelector(".badge")?.remove();
      line.scrollIntoView({block:"nearest"});
      try {
        const result=await sendFile(library,row,index);
        row.message=result.duplicate?"已存在，跳过重复文件":"电脑已接收";
        row.file=null;
      } catch(error){row.message=error.message;row.failed=true;}
      line.querySelector("p").textContent=row.message;
    }
    pendingUploads.set(library,state.uploads.filter(row=>row.failed && row.file));
    showToast(state.uploads.some(row=>row.failed)?"部分文件未上传成功，请查看上传列表。":"资料已接收");
    await refresh(false);
  }finally{state.busy=false;render();}
}
async function doAction(action,id) {
  if(state.busy && action!=="close"){showToast("正在处理，请稍候。");return;}
  if(action==="close"){modal.close();return;}
  if(action==="history"){
    const rows=await api("/api/history");
    dialog("回收站与自动备份",`<p class="muted">删除的资料和题库保存在这里。每天首次批量整理前保留一份题库备份。恢复时会新建独立题库。</p>
      ${rows.map(row=>`<div class="row"><div class="row-main"><strong>${esc(row.name)}</strong>
      <p>${esc(row.reason)} · ${formatDate(row.created)} · ${bytes(row.size)}</p></div>
      <div class="actions">${button("恢复","recover",row.id)}${button("永久删除","purge",row.id,"quiet danger")}</div></div>`).join("") || "<p>暂无备份。</p>"}`);
    return;
  }
  if(action==="purge"){
    if(!confirm("永久删除这份备份？删除后无法再从这里恢复。"))return;
    await api("/api/history/"+id,{method:"DELETE"});
    await doAction("history");
    return;
  }
  if(action==="recover"){
    state.busy=true;
    try{
      const restored=await post("/api/history/"+id);
      modal.close();
      await openLibrary(restored.id);
    }finally{state.busy=false;}
    return;
  }
  if(action==="reload-content"){
    await refresh(false);
    if(state.tab==="items")await loadItems();
    else if(state.query || state.visualSearch)await search(state.query,state.similar);
    else render();
    return;
  }
  if(action==="clear-picks"){selection.clear();render();return;}
  if(action==="paper"){paper();return;}
  if(action==="print"){
    $("printed-paper")?.remove();
    const copy=modal.querySelector(".paper").cloneNode(true);
    copy.id="printed-paper";
    document.body.append(copy);
    modal.close();
    window.addEventListener("afterprint",()=>{
      copy.remove();
      if(!modal.open && selection.size)paper();
    },{once:true});
    window.print();
    return;
  }
  if(action==="batch-tag"){
    dialog("给选中题目追加标签",`<form id="tag-form"><label class="field">高中理科 · 人教版常用知识点${topicOptions()}</label>
      <label class="field">标签<input name="tags" required maxlength="300" placeholder="也可直接输入自定义标签"></label>
      <button class="button primary">应用到 ${selection.size} 道题</button></form>`);
    return;
  }
  if(action==="merge"){
    if(selection.size<2)throw new Error("请按题干顺序选择至少两条。");
    const rows=Array.from(selection.values());
    if(confirm("按勾选顺序合为一题，保留第一条的标题。请确认顺序。\n"+rows.map(r=>r.body.slice(0,32)).join("\n"))){
      await organize("merge",rows);
    }
    return;
  }
  if(action==="split"){
    const row=state.items.find(item=>item.id===id);
    const fields=$("edit-form").elements;
    const edit=$("edit-form");
    if(edit.illustrationsChanged() ||
       ["title","body","answer","tags","caption"].some(key=>row[key]!==fields[key].value)){
      throw new Error("请先保存刚才的修改，再打开题目拆分。");
    }
    const pos=fields.body.selectionStart;
    if(!pos || pos===row.body.length)throw new Error("请将光标放在两道题之间。");
    if(confirm("从光标处拆为两题，已有答案留在第一题。"))await organize("split",[row],{parts:[row.body.slice(0,pos),row.body.slice(pos)]});
    return;
  }
  if(action==="scan"){showScans();return;}
  if(action==="album"){$("scan-album").click();return;}
  if(action==="rotate-scan"){
    scanQueue[id].turn=(scanQueue[id].turn+1)%4;
    showScans();
    return;
  }
  if(action==="take-scan"){$("scan-picker").click();return;}
  if(action==="move-scan" || action==="remove-scan"){
    const [row]=scanQueue.splice(Number(id),1);
    if(action==="move-scan")scanQueue.splice(Number(id)-1,0,row);
    else URL.revokeObjectURL(row.url);
    showScans();
    return;
  }
  if(action==="send-scans" || action==="separate-scans"){
    const merge=action==="send-scans";
    const files=merge?[scanFile()]:scanQueue.map(row=>row.file);
    modal.close();
    await upload(files,false,merge);
    return;
  }
  if(action==="retry-upload"){await upload([],true);return;}
  if(action==="clear-picture"){
    await search(state.query,"","");
    return;
  }
  if(action==="photo-search"){$("search-photo").click();return;}
  if(action==="similar"){
    const seed=state.items.find(row=>row.id===id);
    if(!seed)return;
    if(state.tab!=="search"){state.document="";state.answered=false;}
    const previous=state.tab;
    state.tab="search";
    try {await search(seed.body.slice(0,1000),seed.id);}
    catch(error){state.tab=previous;throw error;}
    window.scrollTo(0,0);
    return;
  }
  if(action==="new"){openNew();return;}
  if(action==="rename"){
    dialog("重命名知识库",`<form id="rename-form"><label class="field">名称<input name="name" maxlength="80" required value="${esc(state.detail.name)}"></label>
      <button class="button primary">保存</button></form>`);
    return;
  }
  if(action==="pair"){await pair();return;}
  if(action==="home"||action==="tasks"||action==="settings"){state.view=action;await refresh();return;}
  if(action==="open"){await openLibrary(id);return;}
  if(action==="tab"){
    state.issue="";state.similar="";state.searchMode="";state.feature="";state.visualSearch=false;state.answered=false;
    state.tab=id; state.query="";state.items=[];state.offset=0;state.document="";state.review=false;
    if(id==="items"){await refresh(false);await loadItems();}else await refresh();return;
  }
  if(action==="review-page"||action==="document-items"||action==="issue"){
    state.issue=action==="issue"?id:"";
    state.tab="items";state.review=action==="review-page";state.document=action==="document-items"?id:"";state.offset=0;await loadItems();return;
  }
  if(action==="toggle-review"||action==="clear-document"||action==="prev-items"||action==="next-items"){
    if(action==="toggle-review"){state.review=!state.review;state.offset=0;}
    if(action==="clear-document"){state.document="";state.offset=0;}
    if(action==="prev-items")state.offset=Math.max(0,state.offset-40);
    if(action==="next-items")state.offset+=40;
    await loadItems();return;
  }
  if(action==="edit"){editDialog(id);return;}
  if(action==="files"||action==="camera"||action==="folder"||action==="restore"){
    $(({files:"file-picker",camera:"camera-picker",folder:"folder-picker",restore:"backup-picker"})[action]).click();return;
  }
  if(action==="build"){await post("/api/libraries/"+state.library+"/build");await refresh();showToast("已加入构建队列。");return;}
  if(action==="job"){await post("/api/documents/"+id);await refresh();return;}
  if(action==="ocr-model"){
    if(!confirm("精细识别组件需要联网下载模型，独立版需额外安装 Python 3.12。现在准备？"))return;
    await post("/api/ocr-model");await refresh();return;
  }
  if(action==="model"){await post("/api/model");await refresh();showToast("正在准备本地模型。");return;}
  if(action==="revoke"){await post("/api/revoke");showToast("手机配对已撤销。");return;}
  if(action==="delete-document"||action==="delete-library"){
    if(!confirm(action==="delete-library"?"将整个知识库移入知库回收站？":"将这份资料移入知库回收站？"))return;
    await api((action==="delete-library"?"/api/libraries/":"/api/documents/")+id,{method:"DELETE"});
    if(action==="delete-library")state.view="home";
    selection.clear();await refresh();showToast("已删除。");return;
  }
  if(action==="demo"){
    const lib=await post("/api/libraries",{name:"示例 · 高中物理",mode:"questions"});
    await openLibrary(lib.id);
    const sample="1. 质量为 2 kg 的小车以 3 m/s 运动，求动量。\n答案：6 kg·m/s。\n2. 闭合系统碰撞时，系统动量有何特点？\n答案：总动量守恒。\n3. 物体在匀速圆周运动中，速度的方向是否变化？\n答案：不断变化。";
    await upload([new File([sample],"原创示例题.txt",{type:"text/plain"})]);return;
  }
}
document.addEventListener("click",async event=>{
  const control=event.target.closest("[data-action]");if(!control)return;
  if(control.tagName==="A")event.preventDefault();
  try{await doAction(control.dataset.action,control.dataset.id||"");}catch(error){showToast(error.message);}
});
document.addEventListener("submit",async event=>{
  const form=event.target;event.preventDefault();
  if(state.busy)return;
  const data=new FormData(form);
  const submitter=event.submitter;if(submitter)submitter.disabled=true;
  try{
    if(form.id==="figure-budget"){
      await post("/api/figure-budget",{daily:Number(data.get("daily"))});
      await refresh();
      showToast("读图额度已更新。");
    }
    else if(form.id==="tag-form"){await organize("tag",Array.from(selection.values()),{tag:data.get("tags")});}
    else if(form.id==="new-form"){
      const item=await post("/api/libraries",{name:data.get("name"),mode:data.get("mode")});modal.close();await openLibrary(item.id);
    }else if(form.id==="rename-form"){await post("/api/libraries/"+state.library,{name:data.get("name")});modal.close();await refresh();}
    else if(form.id==="search-form" || form.id==="photo-form"){
      if(form.querySelector("#crop-box:not([hidden])"))throw new Error("请先保留选区或取消框选。");
      const query=String(data.get("query")).trim();
      const feature=form.id==="photo-form"?data.get("feature")||"":state.feature;
      if(!query && !feature)throw new Error("请输入题干或选择配图。");
      const filters=new FormData($("search-form"));
      state.document=filters.get("source");
      state.answered=filters.has("answered");
      await search(query,form.id==="search-form" && query===state.query ? state.similar : "",feature);
      if(form.id==="photo-form")modal.close();
    }
    else if(form.id==="edit-form"){
      const row=state.items.find(item=>item.id===form.dataset.id);
      if(form.uploading)throw new Error("正在读取配图，请稍后保存。");
      const next=submitter?.name==="next";
      if(form.querySelector("#crop-box:not([hidden])"))throw new Error("请先保留选区或取消框选。");
      const upcoming=state.items.find(item=>item.reason && item.id!==row.id);
      await post("/api/items/"+form.dataset.id,{title:data.get("title"),body:data.get("body"),answer:data.get("answer"),
        ...(form.illustrationsChanged()?{figures:form.figureRefs(),figuresConfirmed:data.has("figuresConfirmed")}:{}),
        caption:data.get("caption"),
        tags:data.get("tags"),updated:row.updated,confirmed:next || data.has("confirmed")});
      selection.delete(row.id);
      await refresh(false);
      if(state.tab==="search"){
        await search(state.query,state.similar);
        if(form.isConnected)modal.close();
      }
      else {
        if(next && !state.review && state.issue!=="figure_review"){state.review=true;state.offset=0;}
        await loadItems();
        if(!form.isConnected || !modal.open)return;
        modal.close();
        if(next){
          const candidate=state.items.find(item=>item.id===upcoming?.id) || state.items[0];
          if(candidate){editDialog(candidate.id);return;}
          showToast("当前筛选范围已校对完成。");
          return;
        }
      }
      showToast("已保存并更新索引。");
    }
  }catch(error){showToast(error.message);}finally{if(submitter)submitter.disabled=false;}
});
document.addEventListener("change",event=>{
  const input=event.target;
  if(input.id==="print-answers"){$("key-page").hidden=!input.checked;return;}
  if(input.dataset.pick){
    if(input.checked && selection.size>=50){input.checked=false;showToast("一次最多选 50 题");return;}
    if(input.checked)selection.set(input.dataset.pick,state.items.find(row=>row.id===input.dataset.pick));
    else selection.delete(input.dataset.pick);
    updateSelection();
    return;
  }
  if(input.classList.contains("topic") && input.value){
    const tags=input.form.elements.tags;
    tags.value=Array.from(new Set([...tags.value.split(" / "),...input.value.split(" / ")].filter(Boolean))).join(" / ");
    input.value="";
    return;
  }
  if(input.id==="issue"){
    state.issue=input.value;
    state.offset=0;
    void loadItems().catch(error=>showToast(error.message));
    return;
  }
  if(["scan-picker","scan-album","search-photo"].includes(input.id)){
    const files=Array.from(input.files);
    const file=files[0];
    input.value="";
    if(!file)return;
    if(input.id==="search-photo")void photoQuery(file).catch(error=>showToast(error.message));
    else if(modal.open && $("scan-list")){
      for(const picture of files)scanQueue.push({file:picture,url:URL.createObjectURL(picture),turn:0,answer:false});
      showScans();
    }
    return;
  }
  if(input.form?.id==="search-form" && input.name!=="query" && (state.query || state.feature)){
    input.form.requestSubmit();
    return;
  }
  if(event.target.id==="auto-build"){state.auto=event.target.checked;return;}
  if(["file-picker","camera-picker","folder-picker"].includes(event.target.id)){
    const files=Array.from(event.target.files);event.target.value="";void upload(files).catch(error=>showToast(error.message));
  }
  if(event.target.id==="backup-picker" && event.target.files.length){
    const file=event.target.files[0];event.target.value="";state.busy=true;
    api("/api/restore",{method:"POST",headers:{"Content-Type":"application/octet-stream"},body:file})
      .then(item=>openLibrary(item.id)).then(()=>showToast("备份已恢复。")).catch(error=>showToast(error.message)).finally(()=>state.busy=false);
  }
});
document.addEventListener("dragover",event=>{
  const zone=event.target.closest("#dropzone");if(zone){event.preventDefault();zone.classList.add("dragging");}
});
document.addEventListener("dragleave",event=>event.target.closest("#dropzone")?.classList.remove("dragging"));
document.addEventListener("drop",event=>{
  const zone=event.target.closest("#dropzone");if(!zone)return;event.preventDefault();zone.classList.remove("dragging");
  void upload(Array.from(event.dataTransfer.files)).catch(error=>showToast(error.message));
});
async function init(){
  try{
    const token=new URLSearchParams(location.hash.slice(1)).get("p");
    let target="";
    if(token){
      const paired=await post("/api/pair",{token});
      target=paired.library;
      history.replaceState(null,"",location.pathname);
    }
    const session=await api("/api/session");state.host=session.host;
    if(!session.trusted){main.innerHTML=empty("请先连接电脑","打开电脑上的知库，点击连接手机，然后扫码。");return;}
    curriculum=await api("/api/curriculum");
    await refresh();
    if(target && state.libraries.some(lib=>lib.id===target))await openLibrary(target);
    setInterval(async()=>{
      if(state.busy||modal.open||document.hidden||document.activeElement?.matches("input,textarea,select"))return;
      if(state.view==="library"&&state.tab!=="files")return;
      try{await refresh();}catch{}
    },3000);
  }catch(error){main.innerHTML=empty("无法连接知识库",error.message);}
}
void init();