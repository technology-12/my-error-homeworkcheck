"use strict";

const extraKeys = ["notes", "plans", "habits", "wishes", "timers", "prints"];
function extraData() { return current().extra || Object.fromEntries(extraKeys.map(key => [key, []])); }
function extraRows(key) { return extraData()[key].filter(row => row.childId === selected); }
function moveExtra(key, fn) {
  const id = selected;
  return save(draft => {
    draft.extra ||= Object.fromEntries(extraKeys.map(name => [name, []]));
    fn(draft.extra[key], id, draft);
  });
}
function localDay(offset = 0) {
  const date = new Date();
  date.setDate(date.getDate() + offset);
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, "0"), String(date.getDate()).padStart(2, "0")].join("-");
}
function currentPoints() {
  const reviews = records().flatMap(row => row.attempts).filter(attempt => attempt.result === "independent").reduce((sum, a) => sum + (a.phase === "transfer" ? 10 : 3), 0);
  const plans = extraRows("plans").flatMap(plan => plan.days).filter(day => day.done).length * 5;
  const habit = extraRows("habits").reduce((sum, entry) => sum + entry.dates.length * 2, 0);
  const timer = extraRows("timers").length * 3;
  const spent = extraRows("wishes").filter(wish => wish.redeemed).reduce((sum, wish) => sum + wish.cost, 0);
  return reviews + plans + habit + timer - spent;
}
let focusClock;
let clockInterval;
function clockLabel() {
  if (!focusClock) return "未开始";
  const remaining = Math.max(0, Math.ceil((focusClock.end - Date.now()) / 1000));
  return remaining ? Math.floor(remaining / 60) + ":" + String(remaining % 60).padStart(2, "0") : "专注结束，待记录";
}
function refreshClock() {
  const clock = document.querySelector("#focus-clock");
  if (clock) clock.textContent = clockLabel();
  const confirm = document.querySelector("#focus-confirm");
  if (confirm) confirm.hidden = !focusClock || focusClock.end > Date.now();
}
function studyPage() {
  const plans = extraRows("plans");
  const habits = extraRows("habits");
  const wishes = extraRows("wishes");
  const score = currentPoints();
  const editing = focusClock?.child === selected;
  const rows = records();
  return `${pageHead("周末陪练", "把待复习题分到每天，孩子完成后再打卡。", child() ? "" : act("添加孩子档案", "add-child"))}
    ${!child() ? "" : `<div class="grid"><div class="stack">
      <section class="card"><h2>学习计划</h2><form data-extra="plan"><label class="field">计划名称<input name="title" placeholder="例如：周末错题复盘" maxlength="100" required></label>
      <div class="field-grid"><label class="field">计划天数<select name="days">${options([2, 3, 5, 7, 14].map(x => [x, x + " 天"]), 3)}</select></label>
      <label class="field">每天题数<select name="count">${options([1, 2, 3, 4, 5].map(x => [x, x + " 道"]), 2)}</select></label></div>
      <label class="field">限定家长标签<select name="tag">${options([["","全部待复习题"],...tagCounts().map(x => [x.name,x.name])])}</select></label>
      <div class="actions"><button class="button primary"${rows.length ? "" : " disabled"}>从待复习错题生成</button></div>${!rows.length ? '<p class="meta">先添加一道错题。</p>' : ""}</form>
      ${plans.map(plan => `<details><summary>${escape(plan.title)} · ${plan.days.filter(d => d.done).length}/${plan.days.length} 天</summary>
        ${plan.days.map((d, i) => `<div class="row"><div>${escape(d.date)}
           ${d.ids.map(id => findRecord(id) ? `<p>${href(shortName(findRecord(id)), "record/" + id, "link")}</p>` : "").join("")}</div>
           ${act(d.done ? "取消打卡" : "当天完成", "extra-plan-day", plan.id + "/" + i)}
           ${act("打印当天题", "extra-plan-print", plan.id + "/" + i, "quiet")}</div>`).join("")}</details>`).join("") || '<p class="meta" style="margin-top:12px">还没有学习计划。</p>'}</section>
      <section class="card"><h2>防错小习惯</h2>
      ${habits.map(item => `<div class="row"><span>${escape(item.title)}</span>${act(item.dates.includes(localDay()) ? "取消今日打卡" : "今天做到了", "extra-habit-toggle", item.id)}</div>`).join("")}
      <form data-extra="habit"><label class="field">新增习惯<input name="title" maxlength="100" required placeholder="例如：写完先代回检查"></label><div class="actions"><button class="button secondary">添加</button></div></form></section>
    </div><div class="stack">
      <section class="card tint"><h2>专注计时</h2>
      ${editing ? `<p id="focus-clock" class="clock">${clockLabel()}</p><div class="actions">${act("取消本次", "extra-clock-stop", "", "quiet")}
        <span id="focus-confirm"${focusClock.end > Date.now() ? " hidden" : ""}>${act("记录这次专注", "extra-clock-confirm")}</span></div>` :
        `<form data-extra="clock"><label class="field">计时时长<select name="minutes">${options([5, 10, 15, 25, 45].map(n => [n, n + " 分钟"]), 15)}</select></label>
        <div class="actions"><button class="button primary">开始专注</button></div></form>`}</section>
      <section class="card"><div class="card-head"><h2>家庭心愿</h2><span class="pill">${score} 积分</span></div>
      <p class="meta">独立练习、换题通过、打卡和专注可以累积积分。</p>
      ${wishes.map(item => `<div class="row"><div>${escape(item.title)}<br><span class="meta">${item.cost} 积分</span></div>
        ${item.redeemed ? '<span class="pill">已兑换</span>' : score >= item.cost ? act("兑换", "extra-wish-redeem", item.id) : '<span class="meta">积分还不够</span>'}</div>`).join("")}
      <form data-extra="wish"><div class="field-grid"><label class="field">心愿<input name="title" maxlength="100" required></label>
      <label class="field">所需积分<input type="number" name="cost" min="1" max="9999" required></label></div><div class="actions"><button class="button secondary">添加心愿</button></div></form></section>
    </div></div>`}`;
}

let printIds = [];
let printConfig = { title: "错题重做卷", images: true, answers: false, layout: "one", space: 18 };
let printDragId = "";
let printChild = "";
function usePrint(ids) {
  printChild = selected;
  printIds = ids.filter(id => findRecord(id));
  navigate("print");
}
function printChoices() {
  if (printChild !== selected) { printIds = []; printChild = selected; }
  const active = printIds.map(findRecord).filter(Boolean);
  printIds = active.map(row => row.id);
  return active;
}
function printPage() {
  const all = records(), chosen = printChoices();
  return `${pageHead("打印错题卷", "选题后调整顺序，支持打印或在系统对话框里另存 PDF。")}
    <div class="grid print-controls"><div class="stack">
      <section class="card"><h2>从错题本选题</h2>
      ${all.length ? `<div class="actions">${act("全选", "extra-print-all")}${act("清空选择", "extra-print-none", "", "quiet")}</div>` : '<p class="subtle">先录入错题。</p>'}
      ${all.map(row => `<label class="row"><span>${escape(shortName(row))}</span><input class="inline-check" type="checkbox" data-print-id="${escape(row.id)}"${printIds.includes(row.id) ? " checked" : ""}></label>`).join("")}</section>
      <section class="card"><h2>打印历史</h2>
      ${extraRows("prints").slice().reverse().map(entry => `<div class="row"><div>${escape(entry.title)}<br><span class="meta">${dateLabel(entry.at)} · ${entry.ids.length} 道</span></div>${act("重新载入", "extra-print-reload", entry.id)}</div>`).join("") || '<p class="subtle">确认打印后会留下记录。</p>'}</section>
      </div><div class="stack">
      <section class="card"><h2>排版与顺序</h2>
      <label class="field">卷面标题<input id="print-title" maxlength="100" value="${escape(printConfig.title)}"></label>
      <div class="field-grid"><label class="field">版式<select id="print-layout">${options([["one","单列"],["two","双列"],["three","三折栏"]], printConfig.layout)}</select></label><div>
      <label class="inline"><input class="inline-check" type="checkbox" id="print-images"${printConfig.images ? " checked" : ""}> 带配图</label>
      <label class="inline"><input class="inline-check" type="checkbox" id="print-answers"${printConfig.answers ? " checked" : ""}> 另附答案</label></div></div>
      <label class="field">每题作答空间<select id="print-space">${options([[12,"较短"],[18,"普通"],[28,"较长"],[38,"长推导"]],printConfig.space)}</select></label>
      <p class="meta">拖动题目或用上下按钮调整顺序。</p>
      <div id="print-order">${chosen.map((row, i) => `<div class="row" draggable="true" data-drag-print="${escape(row.id)}"><span>${i + 1}. ${escape(shortName(row))}</span>
        <span class="actions">${act("↑", "extra-print-up", row.id, "quiet")}${act("↓", "extra-print-down", row.id, "quiet")}</span></div>`).join("") || '<p class="subtle">还没有选题。</p>'}</div>
      ${chosen.length ? act("打印或另存 PDF", "extra-print-run", "", "button primary") : ""}</section></div></div>
    <section id="paper-preview" class="card paper">${paperMarkup(chosen)}</section>`;
}
function paperMarkup(chosen) {
  return `<h2>${escape(printConfig.title || "错题重做卷")}</h2><p class="meta">姓名 ____________　日期 ____________</p>
    <ol class="paper-grid ${printConfig.layout}">${chosen.map(row => `<li>
    <div class="preserve">${mathText(row.stem || "根据配图重做原题")}</div>
    ${printConfig.images && (row.cleanPhoto || row.photo) ? `<img alt="题目配图" src="${escape(row.cleanPhoto || row.photo)}">` : ""}
    <div class="answer-lines" style="min-height:${printConfig.space}mm"></div></li>`).join("")}</ol>
    ${printConfig.answers && chosen.some(row => row.answer) ? `<section class="paper-answers"><h3>参考答案</h3><ol>${chosen.map(row => `<li class="preserve">${mathText(row.answer || "待补充")}</li>`).join("")}</ol></section>` : ""}`;
}
function printRun() {
  const chosen = printChoices();
  if (!chosen.length) return;
  const localSettings = { ...printConfig, title: printConfig.title || "错题重做卷", ids: [...printIds] };
  document.body.classList.add("print-active");
  try { window.print(); }
  finally { document.body.classList.remove("print-active"); }
  showDialog("记录这次打印？", `<p>如果已打印或保存 PDF，可以把选题和顺序留在历史里。</p>
  <div class="actions">${act("完成并记录", "extra-print-confirm", "", "button primary")}${act("取消", "close")}</div>`);
  dialog.printJob = localSettings;
}
function movePrint(id, offset) {
  const at = printIds.indexOf(id), to = at + offset;
  if (at < 0 || to < 0 || to >= printIds.length) return;
  [printIds[at], printIds[to]] = [printIds[to], printIds[at]];
  render();
}

let batches = [];
let batchFor = "";
let batchBusy = false;
let batchPaused = false;
let batchTags = "";
function getBatch() {
  if (batchFor !== selected) { batches = []; batchFor = selected; batchTags = ""; }
  return batches;
}

function batchPage() {
  const queue = getBatch();
  return `${pageHead("多图录入", "整份试卷可分张上传。AI 能按页拆题，也可以先按原图存档。", child() ? "" : act("添加孩子档案", "add-child"))}
    ${!child() ? "" : `<section class="card">
      <label id="batch-drop" class="field">选择或拖入照片 <small>一次最多 12 张，可逐题编辑，故障只重试失败页。</small>
      <input id="batch-files" type="file" accept="image/*" multiple${batchBusy ? " disabled" : ""}></label>
      <div class="actions" style="margin-top:12px">${batchBusy ? act("本页完成后暂停", "extra-batch-pause") :
        act("AI 逐页拆题", "extra-batch-ai", "", "button primary") + (queue.some(row => row.error) ? act("只重试失败页", "extra-batch-retry") : "")}</div></section>
      ${queue.length ? `<form data-extra="batch" style="margin-top:14px"><fieldset${batchBusy ? " disabled" : ""}>
      ${queue.map((page, i) => `<section class="card"><div class="card-head"><h2>第 ${i + 1} 页 · ${escape(page.name)}</h2>
      ${act("移除", "extra-batch-remove", page.id, "quiet")}</div>
      ${page.error ? `<p class="notice warm">${escape(page.error)}</p>` : ""}
      <details><summary>查看试卷照片</summary><img class="photo" src="${escape(page.photo)}" alt="待入库的试卷"></details>
      ${page.items.map((item, n) => `<div class="batch-item"><label class="inline"><input class="inline-check" type="checkbox" name="chosen" value="${item.id}"${item.checked ? " checked" : ""}> 收入错题本 · 第 ${n + 1} 题</label>
        <label class="field">题干<textarea name="stem-${item.id}" maxlength="3500">${escape(item.stem)}</textarea></label>
        <label class="field">孩子作答<textarea name="work-${item.id}" maxlength="1800">${escape(item.work)}</textarea></label>
        <label class="field">考点<select name="topic-${item.id}">${topicOptions(item.topic)}</select></label>
        <label class="field">错因分类<select name="cause-${item.id}">${classificationOptions(item.cause)}</select></label></div>`).join("")}</section>`).join("")}
      </fieldset><section class="card">${tagField({ tags: model.normalizeTags(batchTags) })}
      <div class="actions"><button class="button primary"${batchBusy ? " disabled" : ""}>保存勾选的错题</button></div></section></form>` :
      '<div class="blank" style="margin-top:12px">选照片后会在这里出现草稿。</div>'}`}`;
}

function readBatchDraft() {
  const form = document.querySelector('form[data-extra="batch"]');
  if (!form || batchBusy) return;
  const data = new FormData(form);
  batchTags = String(data.get("tags") || "");
  const selectedIds = new Set(data.getAll("chosen"));
  getBatch().forEach(page => page.items.forEach(item => {
    item.stem = String(data.get("stem-" + item.id)).trim();
    item.work = String(data.get("work-" + item.id)).trim();
    item.topic = String(data.get("topic-" + item.id));
    item.cause = String(data.get("cause-" + item.id));
    item.checked = selectedIds.has(item.id);
  }));
}

async function loadBatch(files) {
  if (batchBusy || !child()) return;
  readBatchDraft();
  const queue = getBatch();
  const choices = [...files].slice(0, Math.max(0, 12 - queue.length));
  if (!choices.length) { flash("当前最多保留 12 页照片。"); return; }
  const currentChild = selected;
  batchBusy = true;
  render();
  let rejected = 0;
  for (const file of choices) {
    try {
      const photo = await fileAsData(file);
      queue.push({ id: uid(), name: file.name, photo, status: "", error: "",
        items: [{ id: uid(), stem: "", work: "", topic: "other", checked: true }] });
    } catch { rejected++; }
  }
  batchBusy = false;
  if (selected === currentChild && location.hash === "#batch") render();
  if (rejected) flash(rejected + " 张照片未能读取，请另存为 JPG 后重试。");
}

async function scanBatch(onlyFailures) {
  if (batchBusy || !getBatch().length) return;
  readBatchDraft();
  const queue = getBatch().filter(page => onlyFailures ? page.status === "error" : !page.status);
  if (!queue.length) { flash("没有需要识别的新照片。"); return; }
  const owner = selected;
  batchBusy = true;
  batchPaused = false;
  render();
  for (let i = 0; i < queue.length; i++) {
    if (batchPaused || selected !== owner) break;
    const page = queue[i];
    flash("正在识别第 " + (i + 1) + "/" + queue.length + " 页…");
    try {
      const { items } = await requestAi({ task: "batchRecognize", image: page.photo, grade: child()?.grade });
      if (!items.length) throw new Error("未读清这一页，可手动填写。");
      const original = page.items[0];
      if (page.items.length === 1 && !original.stem && !original.work) page.items = [];
      page.items.push(...items.map(item => ({ ...item, id: uid(), checked: true })));
      page.status = "done";
      page.error = "";
    } catch (error) { page.status = "error"; page.error = error.message; }
  }
  batchBusy = false;
  if (selected === owner && location.hash === "#batch") render();
  flash(batchPaused ? "已暂停，已识别的题仍在队列里。" : "识别结束，请逐题核对再保存。");
}

function photoEditor(record) {
  if (!record?.photo) return;
  showDialog("试卷图片精修", `<p class="meta">原图会保留。用滑块取出需要的部分，也可以清淡红笔痕迹，并用画笔覆盖杂线。</p>
    <div class="field-grid">${[["left","左边去掉",0],["top","上边去掉",0],["right","右边去掉",0],["bottom","下边去掉",0]].map(([key, label, v]) =>
      `<label class="field">${label}<input data-crop="${key}" type="range" min="0" max="92" value="${v}"></label>`).join("")}</div>
    <label class="inline"><input class="inline-check" id="paper-clean" type="checkbox"> 淡化红笔与浅色底纹</label>
    <div class="actions">${act("应用裁剪和清理", "extra-image-apply")}${act("撤销涂抹", "extra-image-undo", "", "quiet")}
      <label class="inline"><input class="inline-check" id="paper-brush" type="checkbox"> 开启涂抹</label>
      <label class="inline"><input class="inline-check" id="paper-zoom" type="checkbox"> 放大查看</label></div>
    <div class="actions">${act("用 AI 找配图区", "extra-image-auto", record.id, "quiet")}<span class="meta">点击会把原卷照片发给 DeepSeek。</span></div>
    <label class="field">画笔宽度<input id="brush-width" type="range" min="3" max="70" value="20"></label>
    <div class="canvas-wrap"><canvas id="photo-editor" aria-label="图片编辑画布"></canvas></div>
    <div class="actions">${act("保存精修图", "extra-image-save", record.id, "button primary")}${record.cleanPhoto ? act("移除精修图", "extra-image-clear", record.id, "quiet") : ""}</div>`);
  const canvas = dialog.querySelector("#photo-editor");
  const source = new Image();
  const edition = new Image();
  const history = [];
  let drawing = false;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  const savePoint = () => {
    if (history.length === 6) history.shift();
    history.push(context.getImageData(0, 0, canvas.width, canvas.height));
  };
  const draw = (image, l, t, r, b, clean) => {
    const x = image.width * l, y = image.height * t;
    const w = image.width * (1 - l - r), h = image.height * (1 - t - b);
    canvas.width = Math.max(1, Math.round(w));
    canvas.height = Math.max(1, Math.round(h));
    context.drawImage(image, x, y, w, h, 0, 0, canvas.width, canvas.height);
    history.length = 0;
    if (!clean) return;
    const frame = context.getImageData(0, 0, canvas.width, canvas.height);
    for (let i = 0; i < frame.data.length; i += 4) {
      const [r, g, b] = [frame.data[i], frame.data[i + 1], frame.data[i + 2]];
      const shade = Math.round(r * .299 + g * .587 + b * .114);
      const ink = (r > 103 && r - Math.max(g, b) > 28) || shade > 205 ? 255 : Math.max(0, Math.min(255, Math.round((shade - 45) * 1.15)));
      frame.data[i] = frame.data[i + 1] = frame.data[i + 2] = ink;
    }
    context.putImageData(frame, 0, 0);
  };
  function coordinates(event) {
    const rect = canvas.getBoundingClientRect();
    return [(event.clientX - rect.left) * canvas.width / rect.width, (event.clientY - rect.top) * canvas.height / rect.height];
  }
  canvas.addEventListener("pointerdown", event => {
    if (!dialog.querySelector("#paper-brush").checked || !source.naturalWidth) return;
    drawing = true;
    savePoint();
    const [x, y] = coordinates(event);
    canvas.setPointerCapture(event.pointerId);
    context.strokeStyle = "#fff";
    context.lineWidth = Number(dialog.querySelector("#brush-width").value);
    context.lineCap = context.lineJoin = "round";
    context.beginPath();
    context.moveTo(x, y);
    context.lineTo(x + .15, y + .15);
    context.stroke();
  });
  canvas.addEventListener("pointermove", event => {
    if (drawing) { context.lineTo(...coordinates(event)); context.stroke(); }
  });
  canvas.addEventListener("pointerup", () => { drawing = false; });
  canvas.addEventListener("pointercancel", () => { drawing = false; });
  dialog.querySelector("#paper-zoom").addEventListener("change", event => canvas.classList.toggle("zoom", event.target.checked));
  dialog.querySelector("#paper-brush").addEventListener("change", event => canvas.classList.toggle("brush", event.target.checked));
  source.onload = () => {
    if (!canvas.isConnected) return;
    if (record.cleanPhoto) edition.src = record.cleanPhoto;
    else draw(source, 0, 0, 0, 0, false);
  };
  edition.onload = () => { if (canvas.isConnected) draw(edition, 0, 0, 0, 0, false); };
  source.src = record.photo;
  canvas.editor = {
    apply() {
      if (!source.naturalWidth) return;
      const crop = Array.from(dialog.querySelectorAll("[data-crop]"), el => Number(el.value) / 100);
      if (crop[0] + crop[2] > .94 || crop[1] + crop[3] > .94) throw new Error("保留的区域太窄，请稍微放宽裁剪边界。");
      draw(source, ...crop, dialog.querySelector("#paper-clean").checked);
    },
    undo() { if (history.length) context.putImageData(history.pop(), 0, 0); },
    value() { if (!source.naturalWidth) throw new Error("图片正在加载。"); return canvas.toDataURL("image/jpeg", .91); }
  };
}

const variantMode = [["numbers","同原理换数据"],["context","换情境"],["contrast","容易混淆的对比题"]];
const answerDrafts = new WeakMap();

function imageChoices(record, editing = false) {
  if (!editing && !record?.photo) return "";
  return `<label class="field">解题资料<select name="imageSource">
    <option value="original">${editing ? "题干和当前照片（如有）" : "题干和原卷照片"}</option>
    ${record?.cleanPhoto ? '<option value="crop">题干和精修图</option>' : ""}
    <option value="text">仅文字</option></select></label>`;
}

function optionalPhoto(record) {
  return record?.photo ? `<label class="field"><span><input type="checkbox" name="includeImage" style="width:auto">
    同时发送原卷照片给 DeepSeek</span></label>` : "";
}

function solveControls(record, editing = false) {
  return `${imageChoices(record, editing)}
    <p class="meta">简单整数题可本机计算。调用 DeepSeek 时会发送所选资料、孩子作答和已有答案。整页有多题时，请在题干中指明题号。</p>
    <div class="actions">${act(record?.answer ? "重新解题并复核" : "AI 解题", "extra-answer-ai", record?.id, "button primary")}</div>
    <div class="solution" aria-live="polite" hidden></div>`;
}

function answerDialog(record) {
  showDialog("家长查看答案", `<form data-solution data-id="${escape(record.id)}">
    ${record.answer ? `<div class="notice preserve">${mathText(record.answer)}</div>` : ""}
    ${record.stem ? `<p class="preserve">${mathText(record.stem)}</p>` : ""}
    <img class="photo" hidden alt="将发送的题目配图">
    ${solveControls(record)}
    <div class="actions">${act("编辑原题", "capture", record.id, "quiet")}
    ${record.photo ? act("裁剪配图", "extra-image", record.id, "quiet") : ""}
    ${act("举一反三", "extra-variant", record.id, "quiet")}</div></form>`);
  const form = dialog.querySelector("[data-solution]");
  const cached = answerDrafts.get(record);
  const previous = cached?.input.source || record.answerSource;
  if (previous === "text" || (previous === "crop" && record.cleanPhoto)) {
    if (form.elements.imageSource) form.elements.imageSource.value = previous;
  }
  function preview() {
    const source = form.elements.imageSource?.value || "text";
    const image = source === "crop" ? record.cleanPhoto : source === "original" ? record.photo : "";
    const img = form.querySelector("img");
    img.hidden = !image;
    if (image) img.src = image;
    form.querySelector(".solution").hidden = true;
    const saved = answerDrafts.get(record);
    if (saved && saved.input.source === source && sameQuestion(form, record, saved.input)) {
      displayAnswer(form, record, saved.input, saved.draft);
    }
  }
  form.elements.imageSource?.addEventListener("change", preview);
  preview();
}

function answerSnapshot(form, record) {
  const fields = form.elements;
  const editing = form.dataset.form === "capture";
  const file = fields.camera?.files[0] || fields.photo?.files[0];
  const source = fields.imageSource?.value || "text";
  const cleared = fields.clearPhoto?.checked;
  if (source === "crop" && (file || cleared)) throw Error("原卷已变更，请选择当前照片或仅文字。");
  const image = source === "crop" ? record?.cleanPhoto :
    source === "original" ? file || (!cleared && record?.photo) : "";
  return {
    task: "explain", source, image: image || "",
    stem: editing ? fields.stem.value : record.stem,
    work: editing ? fields.work.value : record.work,
    answer: editing ? fields.answer.value : record.answer || "",
    grade: editing ? fields.studyGrade.value : recordGrade(record),
    subject: editing ? fields.subject.value : record.subject || "数学",
    topic: editing ? fields.topic.value : record.topic
  };
}

function sameQuestion(form, record, input) {
  if (!form.isConnected || !dialog.open || (record && findRecord(record.id) !== record)) return false;
  const now = answerSnapshot(form, record);
  return Object.keys(input).every(key => now[key] === input[key]);
}

function displayAnswer(form, record, input, draft) {
  const target = form.querySelector(".solution");
  target.hidden = false;
  const sections = [
    ["参考答案", draft.answer], ["已知条件", draft.conditions], ["分步讲解", draft.explanation],
    ["验算与复核", draft.verification], ["孩子的作答", draft.comparison], ["家长可以这样问", draft.guidance]
  ].filter(([, value]) => value);
  const value = sections.map(([label, content]) => label + "\n" + content).join("\n\n");
  target.innerHTML = `<p class="meta">${draft.local ? "本机计算 · 已完成验算" : "AI 草稿 · 请对照原题核实条件与结论"}</p>` +
    sections.map(([label, content]) => `<h3>${label}</h3><p class="preserve">${mathText(content)}</p>`).join("");
  const apply = document.createElement("button");
  apply.type = "button";
  apply.className = "button primary";
  apply.textContent = form.hasAttribute("data-solution") ? "保存到本题" : "把草稿填入解析";
  apply.onclick = async () => {
    apply.disabled = true;
    try {
      if (!sameQuestion(form, record, input)) throw Error("资料已变更，请重新解题。");
      if (input.answer && !confirm("用当前草稿替换已有答案与解析？")) return;
      if (!form.hasAttribute("data-solution")) {
        form.elements.answer.value = value;
        form.generatedAnswer = { input, value };
        target.hidden = true;
        return;
      }
      await changeRecord(record.id, row => {
        row.answer = value;
        row.answerSource = input.image ? input.source : "text";
      });
      if (form.isConnected) dialog.close();
      render();
      flash("答案已保存，下次查看可直接打开。");
    } catch (error) { flash(error.message); }
    finally { apply.disabled = false; }
  };
  target.append(apply);
}

async function checkAnswer(control, record) {
  const form = control.closest("form");
  const target = form.querySelector(".solution");
  target.hidden = false;
  target.textContent = "正在核对条件与解题步骤…";
  target.scrollIntoView({ block: "nearest" });
  control.disabled = true;
  try {
    const input = answerSnapshot(form, record);
    if (form.hasAttribute("data-solution")) answerDrafts.delete(record);
    const image = input.image instanceof File ? await fileAsData(input.image) : input.image;
    if (!sameQuestion(form, record, input)) throw Error("资料已变更，请重新解题。");
    const draft = await requestAi({ ...input, image });
    if (!sameQuestion(form, record, input)) throw Error("资料已变更，请重新解题。");
    target.hidden = false;
    if (draft.status === "missing") {
      target.textContent = "还需要补充资料：" + draft.missing;
      return;
    }
    if (form.hasAttribute("data-solution")) {
      answerDrafts.set(record, { input, draft });
    }
    displayAnswer(form, record, input, draft);
  } catch (error) {
    target.hidden = false;
    target.textContent = error.message;
  } finally { control.disabled = false; }
}

function variantDialog(record) {
  showDialog("添加变式题", `<form data-extra="variant" data-id="${escape(record.id)}">
    <label class="field">出题方式<select name="style">${options(variantMode)}</select></label>
    ${optionalPhoto(record)}
    <div class="actions">${act("用 AI 起草", "extra-variant-ai", record.id)}</div>
    <p class="meta">点击会把原题文字、卡点与年级提供给 DeepSeek。保存前请核对答案。</p>
    <label class="field">题干<textarea name="prompt" maxlength="1800" required></textarea></label>
    <label class="field">参考答案<textarea name="answer" maxlength="1800" required></textarea></label>
    <label class="field">这道题练什么<textarea name="why" maxlength="1000"></textarea></label>
    <div class="actions"><button class="button primary">保存变式题</button></div></form>`);
}
function renderVariants(record) {
  const rows = record.variants || [];
  const phase = model.planFor(record);
  return `<section class="card"><h2>举一反三</h2><p class="meta">可手写一道新题，也可让 DeepSeek 起草后再确认。</p>
    ${rows.map((row, i) => `<details><summary>变式 ${i + 1} · ${escape(row.source || "手工")}</summary>
      <p class="preserve">${escape(row.prompt)}</p>${row.why ? `<p class="meta">${escape(row.why)}</p>` : ""}
      <details><summary>查看参考答案</summary><p class="preserve">${escape(row.answer)}</p></details>
      ${["targeted","transfer"].includes(phase.phase) && phase.current &&
        !(phase.phase === "transfer" && record.attempts.some(a => a.variantId === row.id)) ?
        `<form data-extra="variant-practice" data-id="${escape(record.id + "/" + row.id)}">
          ${confidenceField()}
          <label class="field">记录作答<select name="result" required>${options([["","选择结果"],["independent","独立做对"],["helped","提示后做对"],["retry","仍然卡住"]])}</select></label>
          <div class="actions"><button class="button secondary">记录这次练习</button></div></form>` : ""}
      ${act("移除这道变式", "extra-variant-remove", record.id + "/" + row.id, "quiet")}</details>`).join("")}
    <div style="margin-top:12px">${act("添加变式题", "extra-variant", record.id)}</div></section>`;
}
function parentExtra(all) {
  const topicList = [...new Set(all.map(topicName))];
  const notes = extraRows("notes");
  const confirmed = all.filter(row => row.confirmed).length;
  const complete = all.filter(row => model.planFor(row).phase === "complete").length;
  const due = all.filter(row => model.planFor(row).current).length;
  const tags = tagCounts();
  const recent = Array.from({ length: 7 }, (_, i) => {
    const day = localDay(i - 6);
    return { day, added: all.filter(row => localInputDate(row.created) === day).length,
      passed: all.filter(row => row.attempts.some(a => a.phase === "transfer" && a.result === "independent" && localInputDate(a.at) === day)).length };
  });
  const peak = Math.max(1, ...recent.flatMap(row => [row.added, row.passed]));
  return `<section class="card" style="margin-top:16px"><h2>复习进度</h2>
    <div class="source-grid">${[["确认卡点",confirmed],["换题独立通过",complete],["待处理",due]].map(([name,value]) =>
      `<div><p>${name} ${value}/${all.length}</p><progress aria-label="${name}" value="${value}" max="${Math.max(1,all.length)}"></progress></div>`).join("")}</div>
    <h2 style="margin-top:16px">家长标签</h2>${tags.length ?
      `<div class="tag-row">${tags.map(tag => act(tag.name + " · " + tag.open + " 待巩固 / " + tag.count, "filter-tag", tag.name, "tag-chip")).join("")}</div>` :
      '<p class="meta">给错题加标签，就能在这里看同组题的复习进度。</p>'}
    <h2 style="margin-top:16px">最近七天</h2>
    <div class="trend">${recent.map(row => `<div class="trend-row"><span>${row.day.slice(5)}</span><div aria-label="录入 ${row.added} 道，复查通过 ${row.passed} 道">
       <span class="trend-bar added" style="--share:${100 * row.added / peak}%"></span><span class="trend-bar passed" style="--share:${100 * row.passed / peak}%"></span>
       </div><span>${row.added} / ${row.passed}</span></div>`).join("")}</div><p class="meta">左数为录入，右数为换题通过。</p>
    <h2>知识点笔记</h2>
    ${topicList.length ? topicList.map(topic => `<div class="row"><div><strong>${escape(topic)}</strong>
      <p class="meta preserve">${escape(notes.find(row => row.topic === topic)?.text || "还没有笔记")}</p></div>
      ${act("记一条笔记", "extra-note", topic)}</div>`).join("") : '<p class="subtle">添加错题后，可以按考点积累笔记。</p>'}</section>`;
}

function noteDialog(topic) {
  const note = extraRows("notes").find(row => row.topic === topic);
  showDialog("编辑知识点笔记", `<form data-extra="note" data-id="${escape(topic)}">
    <p><strong>${escape(topic)}</strong></p>
    <div class="actions">${act("用 AI 草拟本组共性", "extra-note-ai", topic)}</div>
    <p class="meta">点击会发送本组最多 10 道题的题干和已记录的错因。</p>
    <label class="field">笔记<textarea name="text" maxlength="2000">${escape(note?.text)}</textarea></label>
    <div class="actions"><button class="button primary">保存笔记</button></div></form>`);
}

async function extraAi(action, control, id) {
  control.disabled = true;
  const form = control.closest("form");
  try {
    if (action === "variant-ai") {
      const record = findRecord(id);
      if (!record) return;
      const grade = recordGrade(record);
      const subject = record.subject || model.topics[record.topic].subject || "数学";
      const result = await requestAi({ task: "variant", stem: record.stem, cause: record.cause, topic: record.topic,
        grade, subject, book: recordBook(record), edition: model.isSenior(grade) ? subject === "数学" ? "人教 A 版" : "人教版" : "",
        image: form.elements.includeImage?.checked ? record.photo : "", style: form.elements.style.value });
      if (!form.isConnected || !dialog.open) return;
      for (const name of ["prompt","answer","why"]) if (!form.elements[name].value.trim()) form.elements[name].value = result[name];
      form.dataset.ai = "1";
    } else {
      const items = records().filter(row => topicName(row) === id && row.stem).slice(0, 10)
        .map(row => ({ stem: row.stem, cause: row.confirmed ? row.cause : "unknown" }));
      const result = await requestAi({ task: "summary", items });
      if (!form.isConnected || !dialog.open) return;
      const target = form.elements.text;
      if (target.value.trim()) {
        const area = document.createElement("div");
        area.className = "notice preserve";
        area.textContent = result.summary;
        form.insertBefore(area, target.parentElement);
      } else target.value = result.summary;
    }
    flash("草稿已生成，请核对后保存。");
  } catch (error) { flash(error.message); }
  finally { control.disabled = false; }
}

async function saveExtraEvent(event) {
  const form = event.target.closest("form[data-extra]");
  if (!form) return;
  event.preventDefault();
  if (pending || !child()) return;
  pending = true;
  const field = new FormData(form);
  const title = String(field.get("title") || "").trim();
  const section = form.dataset.extra;
  try {
    if (["habit","wish","plan"].includes(section) && !title) throw new Error("请填写名称。");
    if (section === "habit") await moveExtra("habits", (rows, childId) => rows.push({ id: uid(), childId, title, dates: [] }));
    if (section === "wish") await moveExtra("wishes", (rows, childId) => rows.push({ id: uid(), childId, title, cost: Number(field.get("cost")), redeemed: null }));
    if (section === "plan") {
      const count = Number(field.get("days")), perDay = Number(field.get("count"));
      const tag = String(field.get("tag") || "");
      const candidate = records().filter(row => model.planFor(row).phase !== "complete" &&
        (!tag || recordTags(row).some(name => tagKey(name) === tagKey(tag))));
      if (!candidate.length) throw new Error("没有需要继续复习的错题。");
      const days = Array.from({ length: count }, (_, i) => {
        const available = candidate.filter(row => !model.planFor(row).due ||
          localDay(i) >= localInputDate(model.planFor(row).due));
        return { date: localDay(i), ids: available.length ? Array.from({ length: Math.min(perDay, available.length) }, (_, j) =>
          available[(i * perDay + j) % available.length].id) : [], done: false };
      });
      await moveExtra("plans", (rows, childId) => rows.push({ id: uid(), childId, title, days }));
    }
    if (section === "clock") {
      const minutes = Number(field.get("minutes"));
      focusClock = { child: selected, minutes, end: Date.now() + minutes * 60000 };
      clearInterval(clockInterval);
      clockInterval = setInterval(refreshClock, 500);
    }
    if (section === "note") {
      const topic = form.dataset.id;
      const text = String(field.get("text") || "").trim();
      await moveExtra("notes", (rows, childId) => {
        const at = rows.findIndex(row => row.childId === childId && row.topic === topic);
        if (at >= 0) rows.splice(at, 1);
        if (text) rows.push({ id: uid(), childId, topic, text });
      });
    }
    if (section === "variant") {
      const prompt = String(field.get("prompt")).trim(), answer = String(field.get("answer")).trim();
      if (!prompt || !answer) throw new Error("请补齐题干与答案。");
      await changeRecord(form.dataset.id, row => {
        row.variants ||= [];
        if (row.variants.length >= 30) throw new Error("每道错题最多留 30 道变式。");
        row.variants.push({ id: uid(), prompt, answer, why: String(field.get("why")).trim(), source: form.dataset.ai ? "AI" : "手工", at: Date.now() });
      });
    }
    if (section === "variant-practice") {
      const [id, variantId] = form.dataset.id.split("/");
      const record = findRecord(id);
      const phase = model.planFor(record);
      if (!phase.current || !["targeted","transfer"].includes(phase.phase)) throw new Error("请在复查日回来再试。");
      const variant = (record.variants || []).find(row => row.id === variantId);
      if (!variant) throw new Error("这道变式已经移除。");
      const details = { note: "变式题练习", explain: variant.answer.slice(0, 1000),
        variantId, confidence: field.get("confidence") };
      await changeRecord(id, row => row.attempts.push(model.practiceAttempt(row, field.get("result"), details, Date.now(), exampleMode)));
    }
    if (section === "batch") {
      readBatchDraft();
      const pages = getBatch();
      const childId = selected;
      const grade = child().grade;
      const picked = pages.flatMap(page => page.items.filter(item => item.checked)
        .map(item => {
          const row = { ...newRecord(childId, item.stem, item.work, item.topic, "", page.photo), studyGrade: grade,
            subject: model.topics[item.topic]?.subject || "数学", book: model.topics[item.topic]?.book || "", tags: model.normalizeTags(batchTags) };
          learning.classify(row, item.cause, "batch");
          return row;
        }));
      if (!picked.length) throw new Error("先勾选要收入的题目。");
      await save(draft => { draft.records.unshift(...picked); });
      for (const page of pages) page.items = page.items.filter(item => !item.checked);
      batches = pages.filter(page => page.items.length);
      navigate("book");
      flash("已保存 " + picked.length + " 道错题。");
      return;
    }
    if (form.closest("dialog") && dialog.open) dialog.close();
    render();
  } catch (error) { flash(error.message); }
  finally { pending = false; }
}

function localInputDate(time) {
  const date = new Date(time);
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, "0"), String(date.getDate()).padStart(2, "0")].join("-");
}

async function legacyImport(backup) {
  if (!Array.isArray(backup?.mistakes)) return backup;
  const cleaned = initial();
  const childMap = new Map();
  const idMap = new Map();
  const text = (value, size) => typeof value === "string" ? value.trim().slice(0, size) : "";
  const childProfile = item => {
    const name = text(item?.name, 24) || "导入档案";
    const input = text(item?.grade, 32);
    const grade = model.normalizeGrade(input || item?.stage);
    const id = uid();
    if (item?.id != null) childMap.set(String(item.id), id);
    cleaned.children.push({ id, name, grade });
    return id;
  };
  for (const item of Array.isArray(backup.children) ? backup.children : []) childProfile(item);
  async function picture(values) {
    const choice = values.find(value => typeof value === "string" &&
      /^data:image\/(?:jpeg|png|webp|gif);base64,[A-Za-z0-9+/]+={0,2}$/.test(value));
    if (!choice) return "";
    if (choice.startsWith("data:image/jpeg;") && choice.length <= 8 * 1024 * 1024) return choice;
    const blob = await (await fetch(choice)).blob();
    return fileAsData(blob);
  }
  const photos = new Map();
  for (const item of backup.mistakes) {
    if (!item || typeof item !== "object") continue;
    const stem = text(item.stem, 3500);
    const options = Array.isArray(item.options) ? item.options.map(x => x?.text ? (x.label ? x.label + ". " : "") + x.text : "").filter(Boolean) : [];
    const originals = [item.rawPaperImageDataUrl, item.paperImageDataUrl, item.cleanedPaperImageDataUrl, item.croppedDiagramDataUrl];
    const photoKey = originals.find(v => typeof v === "string" && v.startsWith("data:image"));
    if (photoKey && !photos.has(photoKey)) photos.set(photoKey, await picture(originals).catch(() => ""));
    const photo = photos.get(photoKey) || "";
    if (!stem && !photo) continue;
    const childId = childMap.get(String(item.childId)) || cleaned.children[0]?.id || childProfile(item);
    const wholeStem = [stem, ...options].filter(Boolean).join("\n").slice(0, 3500);
    const grade = item.grade || item.stage ? model.normalizeGrade(item.grade || item.stage) :
      cleaned.children.find(profile => profile.id === childId)?.grade;
    const subject = model.normalizeSubject(text(item.subject, 55));
    const topic = model.topicFor(wholeStem, grade, subject);
    const row = newRecord(childId, wholeStem, text(item.wrongNote, 1800), topic, text(item.tag, 55), photo);
    const oldDate = Date.parse(item.createdAt);
    if (Number.isFinite(oldDate) && oldDate >= 0) row.created = oldDate;
    row.subject = subject;
    if (grade) row.studyGrade = grade;
    row.book = model.topics[topic].book || text(item.volume, 50);
    row.tags = model.normalizeTags(text(item.tag, 20));
    row.unit = text([item.textbookVersion, item.volume, item.chapter, item.lesson].filter(x => typeof x === "string").join(" / "), 55);
    row.questionType = text(item.questionType, 55);
    row.answer = text(item.answer, 3500);
    const originalCause = text(item.errorType, 65);
    if (originalCause) row.note = "原版错因记录：" + originalCause + "。可以重新确认。";
    if (Array.isArray(item.variants)) row.variants = item.variants.slice(0, 30).map(v => ({
      id: uid(), prompt: text(v?.stem, 1800), answer: text(v?.answer, 1800), why: "", source: "手工"
    })).filter(v => v.prompt && v.answer);
    if (item.id != null) idMap.set(String(item.id), row);
    cleaned.records.push(row);
  }
  cleaned.extra = Object.fromEntries(extraKeys.map(key => [key, []]));
  for (const item of (Array.isArray(backup.printHistory) ? backup.printHistory : []).slice(0, 60).reverse()) {
    const rows = (Array.isArray(item?.items) ? item.items : []).map(row => idMap.get(String(row?.id))).filter(Boolean);
    for (const childId of new Set(rows.map(row => row.childId))) {
      const at = Date.parse(item.printedAt);
      cleaned.extra.prints.push({ id: uid(), childId, at: Number.isFinite(at) && at >= 0 ? at : Date.now(),
        ids: rows.filter(row => row.childId === childId).map(row => row.id), title: text(item.title, 100) || "原版错题卷",
        images: true, answers: false, layout: /三/.test(item.layout) ? "three" : /双/.test(item.layout) ? "two" : "one" });
    }
  }
  return cleaned;
}

async function extraAction(action, control, id, record) {
  if (action === "answer" && record) { answerDialog(record); return; }
  if (action === "answer-ai") { await checkAnswer(control, record); return; }
  if (action === "image-auto" && record?.photo) {
    control.disabled = true;
    try {
      const crop = await requestAi({ task: "diagram", image: record.photo });
      if (!control.isConnected || !dialog.open) return;
      if (!crop.found) { flash("AI 没找到明确的配图，可以用滑块手动裁剪。"); return; }
      const edges = { left: crop.left, top: crop.top, right: 100 - crop.right, bottom: 100 - crop.bottom };
      Object.entries(edges).forEach(([key, value]) => { dialog.querySelector('[data-crop="' + key + '"]').value = value; });
      dialog.querySelector("#photo-editor").editor.apply();
      flash("已定位候选配图区。核对后保存精修图。");
    } catch (error) { flash(error.message); }
    finally { control.disabled = false; }
    return;
  }
  if (["variant-ai","note-ai"].includes(action)) { await extraAi(action, control, id); return; }
  if (action === "batch-ai" || action === "batch-retry") { await scanBatch(action === "batch-retry"); return; }
  if (action === "batch-pause") { batchPaused = true; return; }
  pending = true;
  try {
    if (action === "variant" && record) { variantDialog(record); return; }
    if (action === "note") { noteDialog(id); return; }
    if (action === "image" && record) { photoEditor(record); return; }
    if (action === "image-apply" || action === "image-undo") {
      const editor = dialog.querySelector("#photo-editor")?.editor;
      if (editor) (action === "image-apply" ? editor.apply : editor.undo)();
      return;
    }
    if (action === "image-save" || action === "image-clear") {
      const cleanPhoto = action === "image-clear" ? "" : dialog.querySelector("#photo-editor").editor.value();
      const invalidate = record.answerSource === "crop" && cleanPhoto !== record.cleanPhoto;
      if (invalidate && !confirm("精修图将变更。清除依据旧图生成的解析并继续？")) return;
      await changeRecord(id, row => {
        row.cleanPhoto = cleanPhoto;
        if (invalidate) {
          row.answer = "";
          delete row.answerSource;
        }
      });
      dialog.close();
    }
    if (action === "variant-remove") {
      const [recordId, variantId] = id.split("/");
      await changeRecord(recordId, row => { row.variants = row.variants.filter(v => v.id !== variantId); });
    }
    if (action === "batch-remove") {
      if (batchBusy) return;
      readBatchDraft();
      batches = getBatch().filter(row => row.id !== id);
    }
    if (action === "plan-day" || action === "plan-print") {
      const [planId, index] = id.split("/");
      const plan = extraRows("plans").find(row => row.id === planId);
      const date = plan?.days[Number(index)];
      if (!date) return;
      if (action === "plan-print") { usePrint(date.ids); return; }
      await moveExtra("plans", rows => {
        const day = rows.find(row => row.id === planId).days[Number(index)];
        day.done = !day.done;
      });
    }
    if (action === "habit-toggle") await moveExtra("habits", rows => {
      const habit = rows.find(row => row.id === id);
      const today = localDay();
      if (habit.dates.includes(today)) habit.dates = habit.dates.filter(d => d !== today);
      else habit.dates.push(today);
    });
    if (action === "wish-redeem") {
      const wish = extraRows("wishes").find(row => row.id === id);
      if (!wish || wish.redeemed || currentPoints() < wish.cost) return;
      await moveExtra("wishes", rows => { rows.find(row => row.id === id).redeemed = Date.now(); });
    }
    if (action === "clock-confirm" && focusClock?.child === selected && focusClock.end <= Date.now()) {
      await moveExtra("timers", (rows, childId) => rows.push({ id: uid(), childId, at: Date.now(), minutes: focusClock.minutes }));
      focusClock = null;
      clearInterval(clockInterval);
    }
    if (action === "clock-stop") { focusClock = null; clearInterval(clockInterval); }
    if (action === "print-all") printIds = records().map(row => row.id);
    if (action === "print-none") printIds = [];
    if (action === "print-up" || action === "print-down") { movePrint(id, action === "print-up" ? -1 : 1); return; }
    if (action === "print-run") { printRun(); return; }
    if (action === "print-record") { usePrint([id]); return; }
    if (action === "print-reload") {
      const entry = extraRows("prints").find(row => row.id === id);
      if (entry) { printConfig = { title: entry.title, layout: entry.layout, answers: entry.answers, images: entry.images, space: entry.space || 18 }; usePrint(entry.ids); }
      return;
    }
    if (action === "print-confirm" && dialog.printJob) {
      const job = dialog.printJob;
      await moveExtra("prints", (rows, childId) => {
        rows.push({ ...job, childId, id: uid(), at: Date.now() });
        const same = rows.filter(row => row.childId === childId);
        if (same.length > 60) rows.splice(rows.indexOf(same[0]), 1);
      });
      dialog.printJob = null;
      dialog.close();
    }
    render();
  } catch (error) { flash(error.message); }
  finally { pending = false; }
}

document.addEventListener("submit", event => { void saveExtraEvent(event); });
document.addEventListener("input", event => {
  if (event.target.id !== "print-title") return;
  printConfig.title = event.target.value;
  document.querySelector("#paper-preview").innerHTML = paperMarkup(printChoices());
});
document.addEventListener("change", event => {
  const target = event.target;
  if (target.id === "batch-files") { void loadBatch(target.files); return; }
  if (target.dataset.printId) {
    if (target.checked) printIds.push(target.dataset.printId);
    else printIds = printIds.filter(id => id !== target.dataset.printId);
    render();
  }
  if (["print-layout","print-images","print-answers","print-space"].includes(target.id)) {
    const key = target.id.slice(6);
    printConfig[key] = key === "space" ? Number(target.value) : target.type === "checkbox" ? target.checked : target.value;
    document.querySelector("#paper-preview").innerHTML = paperMarkup(printChoices());
  }
});
document.addEventListener("dragstart", event => {
  const row = event.target.closest("[data-drag-print]");
  if (!row) return;
  printDragId = row.dataset.dragPrint;
  event.dataTransfer.setData("text/plain", printDragId);
});
document.addEventListener("dragover", event => {
  if (event.target.closest("#batch-drop") || (printDragId && event.target.closest("[data-drag-print]"))) event.preventDefault();
});
document.addEventListener("dragend", () => { printDragId = ""; });
document.addEventListener("drop", event => {
  if (event.target.closest("#batch-drop")) { event.preventDefault(); void loadBatch(event.dataTransfer.files); return; }
  const row = event.target.closest("[data-drag-print]");
  const index = printIds.indexOf(row?.dataset.dragPrint);
  if (index < 0 || !printIds.includes(printDragId)) return;
  event.preventDefault();
  printIds = printIds.filter(id => id !== printDragId);
  printIds.splice(index, 0, printDragId);
  printDragId = "";
  render();
});
