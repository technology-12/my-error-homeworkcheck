"use strict";

const model = window.Notebook;
const learning = window.LearningPath;
const main = document.querySelector("#main");
const dialog = document.querySelector("#dialog");
const childSelect = document.querySelector("#child");
const status = document.querySelector("#status");
const aiDrafts = new WeakMap();
const aiRequests = new WeakMap();
const exampleId = "example";
const sampleRows = [
  ["1/2 + 1/3 = ?", "我把分子加一起、分母加一起，得到 2/5。", "fraction"],
  ["一袋贴纸有 8 张，4 袋另加 3 张散装贴纸，一共多少张？", "列式是 4 × 8 + 3，我算成了 34。", "relation"],
  ["水壶里有 3.4 升水，倒出 0.86 升，还剩多少？", "这道题没有写第一步。", "decimal"]
];
const seniorSampleRows = [
  ["求 f(x)=√(x-1)/(x-3) 的定义域。", "我只检查了根号里面，写成 [1,+∞)。", "hsFunction", ["月考", "重点复练"]],
  ["已知椭圆 x²/36+y²/20=1，求两个焦点之间的距离。", "我算出 c=4，直接把 4 当成了答案。", "hsConics", ["模拟卷", "易混淆"]],
  ["若 f(x)=x³-12x，在区间 (-2,2) 上是增函数还是减函数？", "我看到最高次项为正，以为它在这里递增。", "hsDerivative", ["考前回看", "重点复练"]],
  ["2 kg 小车以 3 m/s 撞上静止的 4 kg 小车，碰后粘连。忽略外力冲量，求共同速度。", "我把两车速度直接平均了。", "hsMomentum", ["月考", "重点复练"]],
  ["恒温下，已达平衡的 A(g) ⇌ 2B(g) 被压缩。平衡向哪个方向移动？", "我只看到压强增大，没有比较两边的气体化学计量数。", "hsEquilibrium", ["模拟卷", "易混淆"]],
  ["估算草地上蒲公英的种群密度，能否只在花开得最密处取样？", "我选了最容易找到蒲公英的位置。", "hsEcology", ["课堂作业", "易混淆"]]
];
const initial = () => ({ schema: 1, revision: 0, children: [], records: [] });
let state = initial();
let db;
let selected = localStorageValue("reader") || "";
let lastChild = "";
let example = makeExample();
let exampleMode = false;
let pending = false;
let statusTimer;
let bookFilter = "";
let bookPhase = "";
let bookSubject = "";
let bookTag = "";
let bookEditionUnit = "";
let bookCause = "";
const bookSelection = new Set();
const bookPageSize = 18;
let bookLimit = bookPageSize;
let sourceData = { context: "", topic: "fraction", cause: "concept", grade: "五年级", results: [], message: "", status: "" };
let sourceRun = 0;

let syncRole = "";
let localSnapshot;
let syncBusy = false;
let sharePoll;
let joinError = "";

async function shareRequest(route, body) {
  const resp = await fetch("/api/household/" + route, {
    method: body === undefined ? "GET" : "POST",
    headers: body === undefined ? {} : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(25000)
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) throw Object.assign(new Error(data.error || "暂时连不到家庭错题库。"), { status: resp.status });
  return data;
}

function reconcileChild() {
  if (!state.children.some(item => item.id === selected)) selected = state.children[0]?.id || "";
}

async function syncRead(force = false) {
  const result = await shareRequest("state" + (force ? "" : "?after=" + state.revision));
  if (!result.data) return false;
  model.validateNotebook(result.data);
  state = result.data;
  if (!exampleMode) reconcileChild();
  return true;
}

async function syncInitialize() {
  if (location.protocol === "file:") return;
  try { syncRole = (await shareRequest("info")).role; }
  catch (error) {
    if (/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(location.hostname)) {
      syncRole = "guest";
      joinError = "连接不到家庭错题库，请确认电脑还在同一 Wi-Fi 并保持同步服务开启。";
    }
    return;
  }
  localSnapshot = state;
  state = initial();
  const token = location.hash.match(/^#pair\/([A-Za-z0-9_-]{22})$/)?.[1];
  if (token) {
    try {
      await shareRequest("pair", { token });
      syncRole = syncRole === "host" ? "host" : "paired";
    } catch (err) { joinError = err.message; }
    history.replaceState(null, "", "#home");
  }
  if (!["host", "paired"].includes(syncRole)) return;
  try { await syncRead(true); }
  catch (err) { joinError = err.message; }
  sharePoll = setInterval(() => { void pollShared(); }, 3500);
  window.addEventListener("focus", () => { void pollShared(); });
}

async function pollShared() {
  if (syncBusy || pending || dialog.open || document.hidden || document.activeElement?.matches("input, textarea, select")) return;
  syncBusy = true;
  try {
    const changed = await syncRead();
    if (joinError) { joinError = ""; if (!changed) render(); }
    if (changed && !exampleMode) render();
  } catch (error) {
    if (error.status === 403) {
      syncRole = "guest";
      clearInterval(sharePoll);
    }
    const issue = error.status === 403 ? error.message : "家庭错题库暂未连接。请确认电脑服务仍在运行。";
    if (joinError !== issue) { joinError = issue; if (!exampleMode) render(); }
  } finally { syncBusy = false; }
}

async function syncSave(updated) {
  if (syncBusy) throw new Error("正在接收另一台设备的更新，请稍后再保存。");
  syncBusy = true;
  try {
    const result = await shareRequest("state", updated);
    updated.revision = result.revision;
    state = updated;
  } catch (err) {
    if (err.status === 409) await syncRead(true).catch(() => {});
    throw err;
  } finally { syncBusy = false; }
}

function shareDialog() {
  if (syncRole !== "host") {
    const message = syncRole === "paired" ? "已连接到电脑上的家庭错题库。可以直接拍题、编辑和复习。" :
      "在电脑上关闭普通启动窗口，双击 start-lan-windows.cmd。电脑和手机连同一 Wi‑Fi，再从电脑页面点「手机同步」。";
    showDialog("手机同步", `<p>${escape(message)}</p>`);
    return;
  }
  const canImport = state.revision === 0 && localSnapshot?.children.length > 0;
  showDialog("手机与电脑同步", `<p>手机和电脑连同一 Wi‑Fi。每台设备扫一次二维码，连接后即可一起使用。</p>
    <div class="actions">${act("生成配对二维码", "pair-code", "", "button primary")}${act("撤销手机配对", "pair-revoke", "", "quiet")}</div>
    <div id="pair-code" aria-live="polite"></div>
    ${canImport ? `<div class="notice">检测到本浏览器有旧档案，当前家庭错题库为空。
      ${act("把已有档案复制到家庭错题库", "share-import")}</div>` : ""}`);
}

async function pairCode(revoke) {
  const target = dialog.querySelector("#pair-code");
  if (!target) return;
  target.textContent = "正在处理…";
  try {
    const result = await shareRequest("invite", { revoke });
    if (revoke) { target.textContent = "已撤销各手机的配对。"; return; }
    if (!result.urls.length) { target.textContent = "没有找到局域网 IPv4 地址。请先让电脑连上 Wi‑Fi。"; return; }
    target.innerHTML = `<canvas id="pair-qr" class="pair-qr" role="img" aria-label="手机配对二维码"></canvas>
      <label class="field">电脑的接入地址<select id="pair-network">${options(result.urls.map(url => [url, new URL(url).host]))}</select></label>
      <p class="meta" id="pair-address"></p><p class="meta">此码有效 5 分钟，一次只配对一台设备。识别不到时可在手机浏览器输入完整地址。</p>`;
    const picker = target.querySelector("#pair-network");
    const draw = () => {
      const url = picker.value;
      window.PairQR.draw(target.querySelector("#pair-qr"), url);
      target.querySelector("#pair-address").textContent = url;
    };
    picker.addEventListener("change", draw);
    draw();
  } catch (error) { target.textContent = error.message; }
}

function localStorageValue(key, value) {
  try {
    if (value === undefined) return localStorage.getItem("jt-yf-" + key);
    localStorage.setItem("jt-yf-" + key, value);
  } catch {}
}

function makeExample(high = false) {
  return { ...initial(), children: [{ id: exampleId, name: high ? "高中演示档案" : "演示档案", grade: high ? "高二" : "五年级" }],
    records: (high ? seniorSampleRows : sampleRows).map(([stem, work, topic, tags], i) => {
      const item = newRecord(exampleId, stem, work, topic, "", "", "demo" + i);
      if (!high) return item;
      const { subject, book } = model.topics[topic];
      return { ...item, studyGrade: i === 0 ? "高一" : "高二", subject, book, tags };
    }) };
}

function uid() {
  return globalThis.crypto?.randomUUID?.() || Date.now().toString(36) + "-" + Math.random().toString(36).slice(2);
}

function newRecord(childId, stem, work, topic, customTopic, photo, id = uid()) {
  return { id, childId, stem, work, topic, customTopic, photo, created: Date.now(), confirmed: false,
    cause: "unknown", observation: "unsure", marked: ["", ""], note: "", basis: "", attempts: [], links: [] };
}

function openDb() {
  return new Promise((resolve, reject) => {
    const op = indexedDB.open("jieti-youfang", 1);
    op.onupgradeneeded = () => op.result.createObjectStore("work");
    op.onerror = () => reject(op.error);
    op.onsuccess = () => resolve(op.result);
  });
}

function readDb() {
  return new Promise((resolve, reject) => {
    const req = db.transaction("work").objectStore("work").get("notebook");
    req.onsuccess = () => resolve(req.result || initial());
    req.onerror = () => reject(req.error);
  });
}

function writeDb(value, previous) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction("work", "readwrite");
    const store = tx.objectStore("work");
    const read = store.get("notebook");
    let conflict = false;
    read.onsuccess = () => {
      if ((read.result?.revision || 0) !== previous) {
        conflict = true;
        tx.abort();
      } else {
        store.put(value, "notebook");
      }
    };
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(new Error(conflict ? "另一个标签页更新了数据。请复制当前填写内容，刷新后再提交。" : "写入未完成，请重试。"));
    tx.onerror = () => reject(new Error("写入未完成，请检查浏览器存储空间。"));
  });
}

async function save(mutator) {
  if (exampleMode) { mutator(example); return; }
  if (syncRole === "guest") throw new Error("请先与电脑配对。");
  const updated = structuredClone(state);
  mutator(updated);
  if (syncRole) { await syncSave(updated); return; }
  if (!db) throw new Error("无法写入浏览器存储。请在普通浏览窗口通过本地服务打开后重试。");
  updated.revision++;
  await writeDb(updated, state.revision);
  state = updated;
}

function escape(value = "") {
  return String(value).replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
}

function mathText(value) {
  const str = String(value || "");
  const matches = str.matchAll(/\\frac\s*\{([^{}\n]{1,80})\}\s*\{([^{}\n]{1,80})\}|\\sqrt\s*\{([^{}\n]{1,80})\}|([A-Za-z0-9])\^\{?(-?\d{1,3})\}?/g);
  let result = "", from = 0;
  for (const part of matches) {
    result += escape(str.slice(from, part.index));
    const leaf = x => "<mtext>" + escape(x) + "</mtext>";
    const math = part[1] ? "<mfrac>" + leaf(part[1]) + leaf(part[2]) + "</mfrac>" :
      part[3] ? "<msqrt>" + leaf(part[3]) + "</msqrt>" : "<msup>" + leaf(part[4]) + leaf(part[5]) + "</msup>";
    result += "<math>" + math + "</math>";
    from = part.index + part[0].length;
  }
  return result + escape(str.slice(from));
}

function act(label, name, id = "", cls = "button secondary") {
  return `<button type="button" class="${cls}" data-action="${name}" data-id="${escape(id)}">${escape(label)}</button>`;
}

function href(label, route, cls = "button secondary") {
  return `<a class="${cls}" href="#${escape(route)}">${escape(label)}</a>`;
}

function external(label, url, cls = "button secondary") {
  return `<a class="${cls}" href="${escape(url)}" target="_blank" rel="noopener noreferrer">${escape(label)}</a>`;
}

function flash(message) {
  clearTimeout(statusTimer);
  status.hidden = false;
  status.textContent = message;
  statusTimer = setTimeout(() => { status.hidden = true; }, 4600);
}

function current() { return exampleMode ? example : state; }
function child() { return current().children.find(item => item.id === selected); }
function records() { return current().records.filter(item => item.childId === selected); }
function findRecord(id) { return records().find(item => item.id === id); }
function topicName(record) { return record.topic === "other" && record.customTopic ? record.customTopic : model.topics[record.topic].label; }
function recordGrade(record) { return record?.studyGrade || child()?.grade || ""; }
function recordBook(record) { return record.book || model.topics[record.topic]?.book || ""; }
function recordTags(record) { return record.tags || []; }
function tagKey(tag) { return tag.normalize("NFKC").toLocaleLowerCase("zh-CN"); }
function tagCounts() {
  const tagMap = new Map();
  for (const item of records()) for (const name of recordTags(item)) {
    const key = tagKey(name);
    const summary = tagMap.get(key) || { name, count: 0, open: 0 };
    summary.count++;
    if (model.planFor(item).phase !== "complete") summary.open++;
    tagMap.set(key, summary);
  }
  return [...tagMap.values()].sort((a, b) => b.open - a.open || a.name.localeCompare(b.name, "zh-CN"));
}
function tagChips(tags) {
  return tags.length ? `<div class="tag-row">${tags.map(tag => act(tag, "filter-tag", tag, "tag-chip")).join("")}</div>` : "";
}
function tagField(record) {
  return `<div class="tag-panel">
    <label class="field">家长标签 <small>用逗号分隔，每题最多 12 个。</small>
    <input name="tags" maxlength="280" value="${escape(recordTags(record || {}).join("，"))}" placeholder="例如：月考，重点复练"></label>
    <div class="tag-row" aria-label="常用标签">${model.normalizeTags([...tagCounts().slice(0, 4).map(x => x.name), ...model.tagPresets]).map(tag =>
      act("＋ " + tag, "add-tag-field", tag, "tag-chip")).join("")}</div></div>`;
}
function recordName(record) { return record.stem || "拍照保存的错题"; }
function shortName(record) { return recordName(record).slice(0, 82) + (recordName(record).length > 82 ? "…" : ""); }
function dateLabel(time) { return new Intl.DateTimeFormat("zh-CN", { month: "long", day: "numeric" }).format(time); }
function options(items, selectedValue = "") {
  return items.map(([value, label]) => `<option value="${escape(value)}"${value === selectedValue ? " selected" : ""}>${escape(label)}</option>`).join("");
}
function topicOptions(value, includeOther = true, grade = child()?.grade, subject = "", book = "") {
  const rows = model.topicRows(grade, subject, book, model.topics[value] ? value : "");
  return options(rows.filter(([key]) => includeOther || key !== "other").map(([key, entry]) =>
    [key, model.isSenior(grade) && !subject && entry.subject ? entry.subject + " · " + entry.label : entry.label]), value);
}
function causeOptions(value) { return options(Object.entries(model.causes).map(([key, entry]) => [key, entry.label]), value); }
function pageHead(title, body, actions = "") {
  return `<div class="page-head"><h1>${title}</h1><p class="subtle">${body}</p>${actions && `<div class="actions">${actions}</div>`}</div>`;
}
function navigate(route) {
  const hash = "#" + route;
  if (location.hash === hash) render();
  else location.hash = hash;
}

function recordRow(record) {
  const phase = model.planFor(record);
  return `<div class="row"><div><p>${href(shortName(record), "record/" + record.id, "link")}</p>
    <span class="meta">${escape([recordBook(record), topicName(record)].filter(Boolean).join(" · "))}${phase.due && !phase.current ? " · " + dateLabel(phase.due) + "可复查" : ""}</span>
    ${tagChips(recordTags(record))}</div>
    <span class="pill${phase.phase === "diagnose" ? " warm" : ""}">${phase.label}</span></div>`;
}

function reviewQueue(all) {
  const priority = { transfer: 0, targeted: 1, diagnose: 2 };
  return all.map(item => ({ item, plan: model.planFor(item) })).filter(row => row.plan.current)
    .sort((a, b) => priority[a.plan.phase] - priority[b.plan.phase] ||
      (a.plan.due || a.item.created) - (b.plan.due || b.item.created)).map(row => row.item);
}

function home() {
  const all = records();
  const queue = reviewQueue(all);
  const waiting = all.filter(item => model.planFor(item).phase === "transfer" && !model.planFor(item).current);
  const next = queue[0];
  const group = model.groupsFor(all)[0];
  return `<section class="hero">
    <h1>今天，弄懂一道题。</h1>
    <p>${child() ? escape(child().name) + " · " + queue.length + " 道可复习，" + waiting.length + " 道等待复查。" : "拍下原题和孩子的作答。空着的错因，可以等孩子重做后再确认。"}</p>
    <div class="actions">${act("＋ 拍题或录入", "capture", "", "button primary")}${href("多图录入", "batch")}${next ? href("开始今天复习 →", "record/" + next.id) :
      !all.length && !exampleMode ? act("试一试演示", "demo") + act("高中演示", "demo", "high") : href("查看错题本", "book")}</div>
    </section>
    <div class="grid">
      <section class="card"><div class="card-head"><h2>今天复习</h2><span class="pill">${queue.length} 道</span></div>
      ${queue.length ? queue.slice(0, 5).map(recordRow).join("") : `<div class="blank"><p>${waiting.length ? "今天的练习已做完。等到复查日再用新题验证。" : "拍下第一道错题，它就会出现在这里。"}</p></div>`}
      ${waiting.length ? `<p class="meta" style="margin-top:12px">最近一次复查：${dateLabel(Math.min(...waiting.map(item => model.planFor(item).due)))}</p>` : ""}</section>
      <section class="card tint"><div class="card-head"><h2>家长该怎么帮</h2></div>
      ${group ? `<p><strong>${escape(topicName(group.record))} · ${model.causes[group.record.cause].label}</strong></p><p>${model.causes[group.record.cause].next}</p>
        ${href("查看诊断依据", "insights")}` :
        `<ol class="list"><li>先收起答案，让孩子自己重做。</li><li>问「最先在哪一步卡住？」</li><li>只练卡住的那一步，隔几天再用新题检验。</li></ol>`}
      </section>
    </div>`;
}

function classificationOptions(cause = "unknown") {
  return options([["unknown", "待确认"], ...Object.entries(learning.causes).filter(([key]) => key !== "unknown")], cause);
}

function causeFilters() {
  const tally = learning.counts(records());
  if (!records().length) return "";
  return '<div class="cause-filters" aria-label="按错因筛选">' +
    Object.entries(tally).filter(([, count]) => count).map(([key, count]) => {
      const active = location.hash === "#book" && bookCause === (key === "unknown" ? "pending" : key);
      return `<button type="button" data-action="filter-cause" data-id="${key}" aria-pressed="${active}">
        ${escape(learning.causes[key])}<strong>${count}</strong></button>`;
    }).join("") + "</div>";
}

function recordCard(record) {
  const phase = model.planFor(record);
  const cause = record.confirmed ? record.cause : "unknown";
  return `<article class="card mistake-card">
    <div class="mistake-meta"><span>${escape(record.subject || "数学")} · ${dateLabel(record.created)}</span>
      <label class="mistake-pick"><input type="checkbox" data-book-pick="${escape(record.id)}"${bookSelection.has(record.id) ? " checked" : ""}>选中</label></div>
    ${record.photo ? `<button type="button" class="mistake-image" data-action="preview" data-id="${escape(record.id)}" aria-label="预览试卷">
      <img src="${escape(record.cleanPhoto || record.photo)}" alt="" loading="lazy" decoding="async"></button>` : ""}
    <h2>${href(shortName(record), "record/" + record.id, "mistake-title")}</h2>
    <p class="meta">${escape([recordBook(record), topicName(record)].filter(Boolean).join(" · "))}</p>
    <div class="mistake-badges"><span class="pill${cause === "unknown" ? " warm" : ""}">${escape(learning.causes[cause])}</span>
      <span class="meta">${phase.label}</span></div>
    ${tagChips(recordTags(record))}
    <div class="actions">${act("预览与分类", "preview", record.id, "quiet")}${act("查看答案", "extra-answer", record.id)}</div>
  </article>`;
}

function updateBookSelection() {
  const form = document.querySelector("#book-bulk");
  if (!form) return;
  const count = filteredBook().filter(item => bookSelection.has(item.id)).length;
  form.hidden = !count;
  form.querySelector("#book-selection-count").textContent = "已选 " + count + " 道";
}

function refreshBookRows(resetLimit = true) {
  if (resetLimit) bookLimit = bookPageSize;
  document.querySelector("#book-list").innerHTML = bookRows();
  updateBookSelection();
}

function classifyDialog(record, preview = false) {
  const key = escape(record.id);
  showDialog(preview ? "错题预览" : "分类错因", `
    <p class="meta">${escape([record.subject || "数学", recordBook(record), topicName(record)].filter(Boolean).join(" · "))}</p>
    ${preview && record.photo ? `<img class="photo preview-photo" src="${escape(record.cleanPhoto || record.photo)}" alt="错题照片">` : ""}
    ${record.stem ? `<p class="preserve">${mathText(preview ? record.stem : shortName(record))}</p>` : ""}
    ${preview && record.work ? `<details><summary>孩子的作答</summary><p class="preserve">${escape(record.work)}</p></details>` : ""}
    <form data-form="record-classify" data-id="${key}">
      <label class="field">错因分类<select name="cause">${classificationOptions(record.confirmed ? record.cause : "unknown")}</select></label>
      <div class="actions"><button class="button primary">保存分类</button>
        ${preview ? act("打开详情", "open-record", record.id, "quiet") : ""}</div>
    </form>`);
}

function learningPage() {
  const profile = child();
  if (!profile) return pageHead("学习日志", "先建立档案，错题与练习会按孩子记录。", act("添加孩子档案", "add-child"));
  const all = records();
  const next = reviewQueue(all).slice(0, 4);
  const events = learning.timeline(all);
  const action = act("导出 Markdown", "export-learning") +
    (profile.aiMemory && all.length ? act("AI 生成阶段复盘", "review-learning", "", "button primary") : "");
  return pageHead("学习日志", escape(profile.name + " · " + profile.grade), action) +
    `<div class="grid"><div class="stack">
      <section class="card"><h2>学习时间线</h2>
      ${events.length ? events.slice(0, 18).map(event => `<div class="row"><div>
        <strong>${escape(event.kind)}${event.result ? " · " + escape(event.result) : ""}</strong>
        <p class="meta">${dateLabel(event.at)} · ${escape(learning.localTopic(event.record))}</p></div>
        ${href("查看原题", "record/" + event.record.id, "quiet")}</div>`).join("") :
        '<p class="meta">录入、分类或完成一次练习后，这里会出现学习记录。</p>'}
      ${events.length > 18 ? '<p class="meta">此处显示最近 18 条，导出可查看完整时间线。</p>' : ""}
      </section></div>
      <div class="stack"><section class="card"><h2>接下来</h2>
        ${next.length ? next.map(recordRow).join("") : '<p class="meta">当前没有可立即进行的练习或诊断。</p>'}</section>
      ${profile.learningReviews?.length ? `<section class="card"><h2>已保存的阶段复盘</h2>
        ${profile.learningReviews.slice().reverse().map(review => `<details><summary>${dateLabel(review.at)}</summary>
          <p class="preserve">${escape(review.text)}</p></details>`).join("")}</section>` : ""}
      <section class="card"><h2>AI 学习记忆</h2>
        <p class="meta">开启后，使用 AI 诊断、讲解、出变式或归纳时，会附上这个孩子的错因分布和近期练习摘要。摘要只使用已知考点、分类和练习结果。</p>
        <form data-form="learning-settings" data-id="${escape(profile.id)}">
          <label class="inline"><input class="inline-check" type="checkbox" name="aiMemory"${profile.aiMemory ? " checked" : ""}> AI 使用此档案的学习摘要</label>
          <div class="actions"><button class="button secondary">保存设置</button></div>
        </form>
      </section></div></div>`;
}

async function draftLearningReview(control) {
  const profile = child();
  if (!profile?.aiMemory || !records().length) return;
  control.disabled = true;
  try {
    const { summary } = await requestAi({ task: "learningReview", grade: profile.grade });
    if (selected !== profile.id || location.hash !== "#learning" || !control.isConnected) return;
    showDialog("核对阶段复盘", `<form data-form="learning-review" data-id="${escape(profile.id)}">
      <label class="field">复盘内容<textarea name="review" rows="8" maxlength="1200" required>${escape(summary)}</textarea></label>
      <div class="actions"><button class="button primary">保存复盘</button></div>
    </form>`);
  } finally {
    control.disabled = false;
  }
}

function filteredBook() {
  const value = bookFilter.trim().toLowerCase();
  return records().filter(item =>
    (!bookPhase || model.planFor(item).phase === bookPhase) &&
    (!bookSubject || (item.subject || "数学") === bookSubject) &&
    (!bookTag || recordTags(item).some(tag => tagKey(tag) === tagKey(bookTag))) &&
    (!bookEditionUnit || recordBook(item) === bookEditionUnit) &&
    (!bookCause || (bookCause === "pending" ? !item.confirmed || item.cause === "unknown" : item.confirmed && item.cause === bookCause)) &&
    (!value || [item.stem, item.work, item.unit, item.questionType, topicName(item), item.basis, ...recordTags(item)].join(" ").toLowerCase().includes(value)));
}
function bookRows() {
  const matching = filteredBook();
  if (!matching.length) return '<div class="blank"><p>这里还没有符合条件的错题。</p></div>';
  const cards = '<div class="mistake-grid">' + matching.slice(0, bookLimit).map(recordCard).join("") + "</div>";
  return cards + (matching.length > bookLimit ? '<div class="actions book-more">' +
    act("显示更多 · 已显示 " + bookLimit + " / " + matching.length, "book-more") + "</div>" : "");
}

function book() {
  const subjects = [...new Set(records().map(row => row.subject || "数学"))];
  const volumes = [...new Set(records().map(recordBook).filter(Boolean))];
  return `${pageHead("错题本", "原卷、作答和每一次重做，都留在同一道题里。", act("＋ 拍题或录入", "capture", "", "button primary") + href("多图录入", "batch") + href("选题打印", "print"))}
    ${causeFilters()}
    <section class="card book-controls">
      <div class="filters"><label class="field">搜索<input id="book-query" type="search" value="${escape(bookFilter)}" placeholder="题干、考点、卡点"></label>
      <label class="field">阶段<select id="book-phase">${options([["", "全部"], ["diagnose", "待确认"], ["targeted", "针对练习"], ["transfer", "复查"], ["complete", "已通过"]], bookPhase)}</select></label>
      <label class="field">学科<select id="book-subject">${options([["", "全部"], ...subjects.map(name => [name, name])], bookSubject)}</select></label></div>
      <div class="filters"><label class="field">家长标签<select id="book-tag">${options([["", "全部标签"], ...tagCounts().map(x => [x.name, x.name + " · " + x.count + " 道"])], bookTag)}</select></label>
      <label class="field">册次<select id="book-volume">${options([["", "全部册次"], ...volumes.map(name => [name, name])], bookEditionUnit)}</select></label>
      <label class="field">错因<select id="book-cause">${options([["", "全部错因"],["pending","待确认"],...Object.entries(learning.causes).filter(([key]) => key !== "unknown")], bookCause)}</select></label></div>
      <div class="actions">${act("按当前筛选打印", "print-filtered")}${act("清除筛选", "clear-filters", "", "quiet")}${act("全选筛选结果 / 取消", "select-visible", "", "quiet")}</div>
      <form id="book-bulk" class="book-bulk" data-form="book-classify"${filteredBook().some(item => bookSelection.has(item.id)) ? "" : " hidden"}>
        <strong id="book-selection-count">已选 ${filteredBook().filter(item => bookSelection.has(item.id)).length} 道</strong>
        <label class="sr-only" for="bulk-cause">统一错因</label>
        <select id="bulk-cause" name="cause" required>${options([["", "选择统一错因"]])}${classificationOptions("")}</select>
        <button class="button primary">应用分类</button>
      </form>
    </section>
    <div id="book-list">${bookRows()}</div>`;
}

function insights() {
  const all = records();
  const grouped = model.groupsFor(all);
  const unconfirmed = all.filter(item => !item.confirmed || item.cause === "unknown");
  return `${pageHead("家长诊断", "按考点和卡住的步骤归类。每条判断都可以回看证据。", href("查看学习日志", "learning"))}
    ${causeFilters()}
    ${confidenceReview(all)}
    <div class="grid"><div class="stack"><h2>已经记录的卡点</h2>
      ${grouped.length ? grouped.map(group => {
        const row = group.record;
        const matching = all.filter(item => item.confirmed && (item.subject || "数学") === (row.subject || "数学") &&
          item.topic === row.topic && item.cause === row.cause &&
          (row.topic !== "other" || item.customTopic === row.customTopic));
        return `<section class="card highlight"><div class="card-head"><h3>${escape(topicName(row))} · ${model.causes[row.cause].label}</h3><span class="pill">${group.total} 道</span></div>
          <p class="meta">${group.open} 道仍需巩固 · ${group.recurring} 道练习中再次卡住</p>
          <p>${model.causes[row.cause].next}</p>
          <details><summary>查看原题和判断依据</summary>
          ${matching.map(item => `<p>${href(shortName(item), "record/" + item.id, "link")}<br><span class="meta">${escape(item.basis)}</span></p>`).join("")}</details></section>`;
      }).join("") : '<div class="blank"><p>完成一道错题的短诊断后，这里会出现孩子卡住的步骤。</p></div>'}
      </div><section class="card"><div class="card-head"><h2>还需观察</h2><span class="pill warm">${unconfirmed.length} 道</span></div>
      ${unconfirmed.length ? unconfirmed.map(recordRow).join("") : '<p class="subtle">暂无待确认的错题。</p>'}</section></div>${parentExtra(all)}`;
}

function qOptions(question, key, required = false) {
  return `<label class="field">${escape(question.prompt)}
    <select name="${key}"${required ? " required" : ""}>
      ${options([["", required ? "请选择答案" : "可以稍后作答"], ...question.options.map((option, i) => [String(i), option]), ["stuck", "我卡住了"]])}
    </select></label>`;
}

function diagnose(record) {
  const topic = model.topics[record.topic];
  return `<section class="card highlight"><h2>先看孩子卡在哪一步</h2>
    <p class="subtle">先让孩子尝试原题。下面的小题用来区分是原理、步骤，还是局部算错。</p>
    <form data-form="diagnose" data-id="${escape(record.id)}">
      <label class="field">重做时观察到什么<select name="observation">${options(Object.entries(model.observations).map(([key, value]) => [key, value.label]), record.observation)}</select></label>
      ${topic.probes ? topic.probes.map((question, i) => qOptions(question, "probe" + i)).join("") : `<p class="meta">这个考点暂无内置小检验，可直接记下孩子的第一步。</p>`}
      <label class="field">孩子怎么想的 <small>选填，记一句原话或写出错的那一步</small><textarea name="note" maxlength="1000">${escape(record.note)}</textarea></label>
      <div class="ai-box">
        ${optionalPhoto(record)}
        ${act("用 AI 辅助找错因", "ai-diagnose", record.id)}
        <p class="meta">仅在点击后把题干、作答文字和观察发给 DeepSeek。</p>
        <div class="ai-result" aria-live="polite" hidden></div>
      </div>
      <div class="actions"><button class="button primary">查看诊断建议</button>${act("找同类题源", "find-sources", record.id, "quiet")}</div>
    </form></section>`;
}

function confidenceField() {
  return `<label class="field">核对前有多确定？ <small>选填</small>
    <select name="confidence">${options([["", "跳过"], ...Object.entries(model.confidenceLabels)])}</select></label>`;
}

function confidenceReview(all) {
  const examples = all.flatMap(record => record.attempts.filter(entry => entry.confidence === "high" && entry.result === "retry")
    .map(entry => ({ record, at: entry.at }))).sort((a, b) => b.at - a.at);
  const seen = new Set();
  const unique = examples.filter(({record}) => !seen.has(record.id) && seen.add(record.id));
  if (!unique.length) return "";
  return `<section class="card confidence-review"><div class="card-head"><h2>有把握却做错</h2><span class="pill">${unique.length} 道</span></div>
    <p class="meta">可以问孩子：「你当时用了什么规则？题目里哪个条件能帮你确认？」</p>
    <div class="actions">${unique.slice(0, 4).map(({record}) => href(shortName(record), "record/" + record.id, "button secondary")).join("")}</div>
  </section>`;
}

function practice(record, phase) {
  const question = model.practiceFor(record);
  const transfer = phase.phase === "transfer";
  const eligibleLinks = transfer ? record.links.filter(link => !record.attempts.some(a => a.sourceUrl === link.url)) : record.links;
  if (transfer && !phase.current) return `<section class="card highlight"><h2>${phase.round === 2 ? "第一次复查已通过" : "等到换题复查日"}</h2><p>这道题会在${dateLabel(phase.due)}回到「今天复习」。到时请孩子独立完成一道新题。</p>${href("查看今天复习", "home")}</section>`;
  return `<section class="card highlight"><div class="card-head"><h2>${transfer ? phase.round === 2 ? "第二次换题复查" : "第一次换题复查" : "练卡住的这一步"}</h2><span class="pill">${question ? "原创练习" : "自选练习"}</span></div>
    <p class="subtle">${transfer ? "这次先不看提示。在纸上写出关键一步，再记录结果。" : model.causes[record.cause].next}</p>
    ${record.cause === "unknown" ? `<div class="actions">${act("重新确认卡点", "rediagnose", record.id)}</div>` : ""}
    <form data-form="practice" data-id="${escape(record.id)}">
      ${question ? qOptions(question, "answer", true) : '<p class="notice">请选一道新题在纸上完成。可以用课本、试卷、已收藏题源或下方的变式题。</p>'}
      ${transfer && !question ? '<label class="field">新题来源与题号<input name="reference" required maxlength="125" placeholder="例如：课本第 45 页第 3 题"></label>' : ""}
      ${confidenceField()}
      <label class="field">${question ? "做题时用了提示吗？" : "做题结果"}<select name="help" required>${question ?
      options([["", "请选择"], ["no", "自己完成"], ["yes", "看过提示或有人帮忙"]]) :
      options([["", "请选择"], ["no", "独立做对"], ["yes", "提示后做对"], ["stuck", "还是卡住了"]])}</select></label>
      <label class="field">关键一步 <small>选填，记下孩子的思路</small><textarea name="work" maxlength="1000"></textarea></label>
      <div class="actions"><button class="button primary">记录练习</button>${act("找同类题源", "find-sources", record.id, "quiet")}</div>
    </form>
    ${eligibleLinks.length ? `<details><summary>用已收藏的题练习</summary><p class="subtle">打开原站做题，由家长核对答案后记录。</p>
      <form data-form="external-practice" data-id="${escape(record.id)}" style="margin-top:10px">
        <label class="field">选择已收藏的题<select name="link">${options(eligibleLinks.map(link => [link.id, link.title]))}</select></label>
        ${confidenceField()}
        <label class="field">核对结果<select name="help" required>${options([["", "请选择"], ["no", "独立做对"], ["yes", "提示后做对"], ["stuck", "还是卡住了"]])}</select></label>
        <label class="field">关键一步 <small>选填</small><textarea name="work" maxlength="1000"></textarea></label>
        <div class="actions"><button class="button secondary">记录自选题结果</button></div>
      </form></details>` : ""}</section>`;
}

function recordDetail(record) {
  const phase = model.planFor(record);
  const history = record.attempts.slice().reverse();
  const resultLabel = { independent: "独立做对", helped: "提示后做对", retry: "仍然卡住" };
  const last = record.attempts.at(-1);
  return `${pageHead("错题详情", escape([recordGrade(record), record.subject || "数学", recordBook(record), record.unit, record.questionType, topicName(record)].filter(Boolean).join(" · ")) + " · " + phase.label,
    href("返回错题本", "book", "quiet") + act("编辑原题", "capture", record.id, "quiet") + act("分类错因", "classify", record.id, "quiet") + act("打印此题", "extra-print-record", record.id, "quiet"))}
    <div class="grid">
    <div class="stack">
      <section class="card"><div class="card-head"><h2>原题和作答</h2><span class="pill">${dateLabel(record.created)}</span></div>
      ${record.photo ? `<img class="photo" src="${escape(record.cleanPhoto || record.photo)}" alt="试卷或精修配图">
      ${act("精修图片", "extra-image", record.id, "quiet")}
      ${record.cleanPhoto ? `<details><summary>对照原图</summary><img class="photo" src="${escape(record.photo)}" alt="原卷与手写作答"></details>` : ""}` : ""}
      ${record.stem ? `<p class="preserve">${mathText(record.stem)}</p>` : ""}
      ${record.work ? `<details${phase.phase === "transfer" ? "" : " open"}><summary>孩子原来的作答</summary><p class="preserve">${escape(record.work)}</p></details>` : ""}
      ${act(record.answer ? "查看参考答案与解析" : "家长查看答案", "extra-answer", record.id)}
      </section>
      ${phase.phase === "diagnose" ? diagnose(record) : phase.phase === "complete" ?
        `<section class="card tint"><h2>这道题已独立通过</h2><p>${last?.reviewRound === 2 ? "孩子已在两次分开的复查中独立完成新题。" : "孩子已经用一道新题验证了这个卡点。"}</p>
        ${act("找拓展练习", "find-sources", record.id)}</section>` : practice(record, phase)}
      ${last ? `<section class="card"><h2>上次反馈</h2><p><strong>${resultLabel[last.result]}</strong>${last.note ? " · " + escape(last.note) : ""}</p>
      ${last.explain ? `<p>${escape(last.explain)}</p>` : ""}
      ${last.confidence === "high" && last.result === "retry" ? '<p class="meta">虽然当时很有把握，这一步还值得核对。说出你用的规则，再找题干里的条件验证。</p>' : ""}
      ${last.confidence === "low" && last.result === "independent" ? '<p class="meta">你独立做对了。试着说一遍为什么这个方法成立。</p>' : ""}</section>` : ""}
    </div><div class="stack">
      <section class="card"><div class="card-head"><h2>家长标签</h2>${act("编辑标签", "record-tags", record.id, "quiet")}</div>
      ${tagChips(recordTags(record)) || '<p class="meta">可标记重点复练、考前回看或所在试卷。</p>'}</section>
      <section class="card tint"><h2>家长怎么帮</h2>${record.confirmed ?
        `<p><strong>${model.causes[record.cause].label}</strong></p><p>${escape(record.basis)}</p><p>${model.causes[record.cause].next}</p>${act("更新判断", "rediagnose", record.id, "quiet")}` :
        '<p>先问「你做到哪一步了？」留一点时间让孩子自己说，跳过不会的地方也可以。</p>'}</section>
      <section class="card"><h2>练习记录</h2>${history.length ? history.map(entry =>
        `<div class="row"><span>${escape(entry.phase === "transfer" ? entry.reviewRound === 2 ? "第二次换题复查" : "换题复查" : "卡点练习")}<br><span class="meta">${dateLabel(entry.at)}${entry.confidence ? " · " + model.confidenceLabels[entry.confidence] : ""}${entry.sourceTitle || entry.practiceReference ? " · " + escape(entry.sourceTitle || entry.practiceReference) : ""}</span></span><span class="pill">${resultLabel[entry.result]}</span></div>`).join("") :
        '<p class="subtle">首次练习后，这里会记下孩子用没用提示。</p>'}</section>
      ${renderVariants(record)}
      <section class="card"><h2>收藏的题源</h2>${record.links.length ?
        record.links.map(link => `<div class="row"><div>${external(link.title, link.url, "link")}<br><span class="meta">${model.sources[model.sourceFor(link.url)].title}${link.note ? " · " + escape(link.note) : ""}</span></div>
        ${act("移除", "remove-link", record.id + "/" + link.id, "quiet")}</div>`).join("") :
        '<p class="subtle">可收藏对应的教材章节、公开题或答案链接。</p>'}
        ${act("找同类题源", "find-sources", record.id)}</section>
      <div>${act("删除错题", "delete", record.id, "quiet danger")}</div>
    </div></div>`;
}

function render() {
  const path = location.hash.slice(1) || "home";
  const active = path.startsWith("record/") || path === "batch" ? "book" : path;
  document.querySelectorAll("nav a").forEach(link => {
    if (link.hash === "#" + active) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  });
  childSelect.innerHTML = current().children.length ? options(current().children.map(item => [item.id, item.name]), selected) : options([["", "未建档"]]);
  document.querySelector("#share-button").textContent = syncRole === "paired" ? "已连接电脑" : "手机同步";
  if (syncRole === "guest") {
    main.innerHTML = pageHead("先和电脑配对", escape(joinError || "用手机扫描电脑页面上新生成的二维码，才能打开家庭错题库。"));
    return;
  }
  const record = path.startsWith("record/") && findRecord(path.slice(7));
  const pages = { home, book, insights, learning: learningPage, sources: sourcesPage, batch: batchPage, study: studyPage, print: printPage };
  main.innerHTML = (joinError ? `<p class="notice warm">${escape(joinError)}</p>` : "") +
    (exampleMode ? `<div class="notice warm">你正在演示档案里操作。${act("退出演示", "exit-demo", "", "link")}</div>` : "") +
    (record ? recordDetail(record) : pages[path] ? pages[path]() : pageHead("找不到这道错题", "请确认顶部选中了对应的孩子。", href("返回错题本", "book")));
}

function sourceDefaults(id = "") {
  const record = findRecord(id);
  const grade = recordGrade(record) || "五年级";
  return { context: record?.id || "", topic: record?.topic !== "other" && record?.topic || (model.isSenior(grade) ? "hsFunction" : "fraction"),
    cause: record?.cause || "unknown", grade, results: [], message: "", status: "" };
}

function sourcesPage() {
  const context = findRecord(sourceData.context);
  const available = model.sourceSites(sourceData.grade, sourceData.topic).map(key => [key, model.sources[key]]);
  return `${pageHead("找同类题", "按考点和卡点查找课程、例题或公开练习。" ,
    context ? href("返回这道错题", "record/" + context.id, "quiet") : "")}
    ${context ? `<div class="notice">为这道题找练习：${escape(shortName(context))}</div>` : ""}
    <section class="card" style="margin-bottom:16px">
      <form data-form="search">
        <div class="field-grid"><label class="field">学段或年级<select id="source-grade" name="grade">${options(model.grades.map(g => [g, g]), sourceData.grade)}</select></label>
        <label class="field">考点<select id="source-topic" name="topic">${topicOptions(sourceData.topic, false, sourceData.grade)}</select></label></div>
        <label class="field">卡点<select id="source-cause" name="cause">${causeOptions(sourceData.cause)}</select></label>
        <div class="actions"><button class="button primary"${sourceData.status === "busy" ? " disabled" : ""}>${sourceData.status === "busy" ? "正在检索…" : "站内查看多站结果"}</button>
          ${context ? act("＋ 收藏官方链接", "save-link", context.id) : ""}</div>
        <p class="meta">检索只发送上面选择的年级、考点和卡点。也可以直接从下面的网站分别查找。</p>
      </form>
      ${sourceData.message ? `<p class="notice" aria-live="polite">${escape(sourceData.message)}</p>` : ""}
    </section>
    ${sourceData.results.length ? `<section class="card stack" style="margin-bottom:16px"><h2>官方站点搜索结果</h2>
      ${sourceData.results.map((item, index) => `<div class="row"><div>
      ${external(item.title, item.url, "link")}<p class="meta">${escape(model.sources[item.site].title)} · 请打开核对题目及答案</p>
      <p>${escape(item.description)}</p></div>${context ? act("收藏", "result-link", context.id + "/" + index) : ""}</div>`).join("")}
      </section>` : ""}
    <div class="source-grid">${available.map(([key, site]) => {
      const query = model.sourceQuery(sourceData.topic, sourceData.cause, sourceData.grade, key);
      const url = "https://www.bing.com/search?q=" + encodeURIComponent(query);
      return `<section class="card"><span class="pill">${site.kind}</span><h2 style="margin-top:10px">${site.title}</h2><p class="meta">${site.detail}</p>
        <div class="actions">${external("按所选条件查找", url)}${external(key === "pep" && model.isSenior(sourceData.grade) ? "人教课程资料" : "官网",
          key === "pep" && model.isSenior(sourceData.grade) ? model.senior.courseLink(sourceData.topic) || site.url : site.url, "link")}</div></section>`;
    }).join("")}</div>`;
}

function showDialog(title, body) {
  if (dialog.open) dialog.close();
  dialog.innerHTML = `<div class="card-head"><h2 id="dialog-title">${escape(title)}</h2>${act("关闭", "close", "", "quiet")}</div>${body}`;
  dialog.showModal();
}

function curriculumHint(grade, subject) {
  if (!model.isSenior(grade) || !model.senior.booksFor(subject).length) return "选填，按孩子用的教材填写。";
  const edition = subject === "数学" ? "人教 A 版" : "人教版";
  return edition + "。选择考点也可以自动带出册次。";
}

function captureDialog(record) {
  if (!child()) return childDialog(true);
  const grade = recordGrade(record);
  const subject = model.normalizeSubject(record?.subject || model.topics[record?.topic]?.subject || "数学");
  const book = record ? recordBook(record) : "";
  showDialog(record ? "编辑原题和作答" : "拍题或录入", `<form data-form="capture" data-id="${escape(record?.id || "")}">
    <label class="field">试卷照片 <small>尽量把题目和孩子的笔迹一起拍进去</small>
      <input type="file" name="photo" accept="image/*" id="capture-image"></label>
    <label class="field phone-camera">直接用手机拍照<input type="file" name="camera" accept="image/*" capture="environment" id="capture-camera"></label>
    <div id="capture-preview"${record?.photo ? "" : " hidden"}><img class="photo" alt="原卷预览"${record?.photo ? ' src="' + escape(record.photo) + '"' : ""}></div>
    ${record?.photo ? '<label><input type="checkbox" name="clearPhoto" style="width:auto"> 移除现有照片</label>' : ""}
    <div class="ai-box">
      ${act("AI 识图填写", "ai-recognize", record?.id || "")}
      <p class="meta">点击后会把所选照片发给 DeepSeek。可先裁去姓名、学号等信息。</p>
      <div class="ai-result" aria-live="polite" hidden></div>
    </div>
    <label class="field">题干 <small>选填，只拍照也能保存</small>
      <textarea name="stem" maxlength="3500">${escape(record?.stem)}</textarea></label>
    <label class="field">孩子原来的作答 <small>选填，拍照里已有作答可以留空</small>
      <textarea name="work" maxlength="1800">${escape(record?.work)}</textarea></label>
    <div class="field-grid">
      <label class="field">年级<select id="capture-grade" name="studyGrade">${options(model.grades.map(x => [x, x]), grade)}</select></label>
      <label class="field">学科<input id="capture-subject" name="subject" list="capture-subjects" maxlength="55" value="${escape(subject)}">
      <datalist id="capture-subjects">${model.senior.subjects.map(name => `<option value="${escape(name)}"></option>`).join("")}</datalist></label>
    </div>
    <label class="field">教材册次 <small id="curriculum-edition">${curriculumHint(grade, subject)}</small>
      <input id="capture-book" name="book" list="capture-books" maxlength="50" value="${escape(book)}">
      <datalist id="capture-books">${(model.isSenior(grade) ? model.senior.booksFor(subject) : []).map(name => `<option value="${escape(name)}"></option>`).join("")}</datalist></label>
    <label class="field">考点<select id="capture-topic" name="topic">${options([["auto", "根据题干建议"]], record?.topic || "auto") + topicOptions(record?.topic || "", true, grade, subject, book)}</select></label>
    <label class="field">自填考点 <small>选填，用于「其他或待确认」</small>
      <input name="customTopic" maxlength="55" value="${escape(record?.customTopic)}"></label>
    <label class="field">错因分类<select name="classification">${classificationOptions(record?.confirmed ? record.cause : "unknown")}</select></label>
    ${tagField(record)}
    <details><summary>补充章节、题型或答案</summary>
    <div class="field-grid">
      <label class="field">教材章节<input name="unit" maxlength="55" value="${escape(record?.unit)}"></label>
      <label class="field">题型<input name="questionType" maxlength="55" value="${escape(record?.questionType)}"></label></div>
    <label class="field">参考答案与解析<textarea name="answer" maxlength="3500">${escape(record?.answer)}</textarea></label>
    ${solveControls(record, true)}</details>
    <div class="actions"><button class="button primary">${record ? "保存修改" : "先存下来"}</button></div></form>`);
}

function refreshCaptureTopics(form, subjectChanged = false) {
  const { studyGrade, subject, book, topic } = form.elements;
  const subjectName = model.normalizeSubject(subject.value.trim());
  const existing = topic.value;
  const books = model.isSenior(studyGrade.value) ? model.senior.booksFor(subjectName) : [];
  if (subjectChanged && !books.includes(book.value) &&
      [...form.querySelector("#capture-books").options].some(option => option.value === book.value)) book.value = "";
  const preferredBook = books.includes(book.value) ? book.value : "";
  const allowed = model.topicRows(studyGrade.value, subjectName, preferredBook);
  const value = allowed.some(([key]) => key === existing) ? existing : "auto";
  topic.innerHTML = options([["auto", "根据题干建议"]], value) + topicOptions(value, true, studyGrade.value, subjectName, preferredBook);
  form.querySelector("#capture-books").innerHTML = books.map(name => `<option value="${escape(name)}"></option>`).join("");
  form.querySelector("#curriculum-edition").textContent = curriculumHint(studyGrade.value, subjectName);
}

function tagsDialog(record) {
  showDialog("编辑家长标签", `<form data-form="tags" data-id="${escape(record.id)}">${tagField(record)}
    <div class="actions"><button class="button primary">保存标签</button></div></form>`);
}

function resetBookFilters() {
  bookFilter = bookPhase = bookSubject = bookTag = bookEditionUnit = bookCause = "";
  bookSelection.clear();
  bookLimit = bookPageSize;
}

function childDialog(captureNext = false) {
  if (exampleMode) {
    flash("演示档案已经就绪。退出演示后可创建真实档案。");
    return;
  }
  showDialog("添加孩子档案", `<form data-form="child" data-id="${captureNext ? "capture" : ""}">
    <label class="field">称呼 <small>昵称即可</small><input name="name" maxlength="24" required autofocus></label>
    <label class="field">年级<select name="grade">${options(model.grades.map(g => [g, g]), "五年级")}</select></label>
    <div class="actions"><button class="button primary">${captureNext ? "建档并录题" : "保存档案"}</button>
    ${!captureNext && child() ? act("编辑当前档案", "edit-child", child().id, "quiet") : ""}</div></form>`);
}

function editChildDialog() {
  const row = child();
  if (!row) return;
  showDialog("编辑当前孩子档案", `<form data-form="child-edit" data-id="${escape(row.id)}">
    <label class="field">称呼<input name="name" maxlength="24" value="${escape(row.name)}" required></label>
    <label class="field">年级<select name="grade">${options(model.grades.map(g => [g, g]), row.grade)}</select></label>
    <div class="actions"><button class="button primary">保存修改</button></div></form>`);
}

function mergeMobile(draft, mobile) {
  if (mobile.mode !== "homework" || mobile.version !== 1 || !Array.isArray(mobile.rows)) {
    throw new Error("请选择解题有方手机版完整备份。");
  }
  const mapping = new Map([
    ["不会起步", "start"], ["原理理解有误", "concept"], ["方法不熟", "method"],
    ["计算或抄写错误", "calculation"], ["审题遗漏", "modeling"]
  ]);
  const ids = new Set(draft.records.map(r => r.id));
  let count = 0;
  for (const row of mobile.rows) {
    if (ids.has(row.id)) continue;
    if (typeof row.group !== "string" || row.group.length > 24 || row.text.length > 3500 || row.answer.length > 3500) {
      throw new Error("电脑端支持 24 字内的称呼、各 3500 字内的题干和答案。请先在手机调整后重新备份。");
    }
    let child = draft.children.find(c => c.name === row.group);
    if (!child) {
      child = { id: uid(), name: row.group, grade: "其他" };
      draft.children.push(child);
    }
    const cause = mapping.get(row.cause) || "unknown";
    draft.records.push({
      id: row.id, childId: child.id, topic: "other", customTopic: "", cause,
      observation: "unsure", confirmed: cause !== "unknown", created: row.created,
      stem: row.text, answer: row.answer, photo: row.photo, tags: model.normalizeTags(row.tags.split(/[\s，,、;；]+/)),
      work: "", note: "", basis: "", marked: ["", ""], attempts: [], links: []
    });
    ids.add(row.id);
    count++;
  }
  model.validateNotebook(draft);
  return count;
}

function backupDialog() {
  if (exampleMode) {
    flash("退出演示后，可以备份自己的档案。");
    return;
  }
  showDialog("数据与备份", `<p>备份包括所有孩子的错题、原卷图片、诊断、练习记录和收藏链接。</p>
    <div class="actions">${act("导出备份", "export", "", "button primary")}</div>
    <details><summary>合并手机错题</summary>
      <form data-form="mobile"><p>选择解题有方手机版完整备份。同名孩子合并，跳过重复编号，复习从头开始。新孩子的年级默认为其他。每题最多保留 12 个标签，每个最多 20 字。</p>
      <label class="field">手机备份<input type="file" name="file" accept=".json" required></label>
      <button class="button primary">合并到本机</button></form></details>
    <details><summary>从备份恢复</summary><p>恢复会替换当前错题库。支持新版备份和原版工作台导出的错题 JSON，可以先导出一份备用。</p>
      <form data-form="restore"><label class="field">选择备份文件<input type="file" name="file" accept=".json,application/json" required></label>
        <label><input name="agree" type="checkbox" required style="width:auto"> 我确认替换本机现有数据</label>
        <div class="actions"><button class="button secondary">恢复备份</button></div></form></details>`);
}

function linkDialog(id, result) {
  showDialog("收藏官方题源", `<form data-form="link" data-id="${escape(id)}">
    <label class="field">标题<input name="title" required maxlength="125" value="${escape(result?.title)}" placeholder="例如：五年级上册 · 异分母分数加法"></label>
    <label class="field">官方链接<input name="url" type="url" required maxlength="1500" value="${escape(result?.url)}" placeholder="https://…"></label>
    <label class="field">用途 <small>选填，记下题号、页码或推荐理由</small><input name="note" maxlength="250"></label>
    <div class="actions"><button class="button primary">收藏到这道题</button></div></form>`);
}

function fileAsData(file, preview = false) {
  return new Promise((resolve, reject) => {
    const extensions = /\.(jpe?g|png|gif|webp|bmp|avif|heic|heif)$/i;
    const types = /^image\/(jpeg|png|gif|webp|bmp|avif|heic|heif)$/i;
    if ((!types.test(file.type) && (file.type || !extensions.test(file.name))) || file.size > 25 * 1024 * 1024) {
      reject(new Error("请选 25 MB 以内的常见照片（JPG、PNG、WebP 等）。"));
      return;
    }
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        const ratio = Math.min(1, (preview ? 900 : 2000) / Math.max(img.width, img.height));
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(img.width * ratio));
        canvas.height = Math.max(1, Math.round(img.height * ratio));
        const ctx = canvas.getContext("2d");
        ctx.fillStyle = "#fff";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const data = canvas.toDataURL("image/jpeg", .91);
        if (data === "data:,") throw new Error("图片暂时无法处理，请换一张重试。");
        resolve(data);
      } catch { reject(new Error("图片暂时无法处理，请换一张重试。")); }
      finally { URL.revokeObjectURL(url); }
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("这张照片无法打开。手机原图可以先另存为 JPG 再导入。"));
    };
    img.src = url;
  });
}

function download() {
  saveDownload(JSON.stringify(state, null, 2),
    "jieti-youfang-backup-" + new Date().toISOString().slice(0, 10) + ".json", "application/json");
  flash("已生成备份文件。");
}

function saveDownload(content, filename, type) {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function observationData(record, data) {
  const topic = model.topics[record.topic];
  const observation = String(data.get("observation"));
  const marked = [0, 1].map(i => {
    const answer = data.get("probe" + i);
    return !answer ? "" : answer === "stuck" ? "stuck" : Number(answer) === topic.probes[i].correct ? "right" : "wrong";
  });
  const note = String(data.get("note")).trim();
  return { observation, marked, note };
}

function diagnoseDialog(record, data, ai) {
  const { observation, marked, note } = observationData(record, data);
  const guess = model.infer(observation, marked, note);
  const cause = ai?.cause || guess.cause;
  const basis = ai ? ("AI 建议：" + ai.basis + " 复核问题：" + ai.followUp + "。重做记录：" + guess.basis).slice(0, 1380) : guess.basis;
  showDialog("确认这道题的卡点", `<div class="notice"><strong>${model.causes[cause].label}</strong><p style="margin-bottom:0">${escape(basis)}</p></div>
    <p class="subtle">这是根据这一次作答给出的建议，后续可以更新。</p>
    <form data-form="confirm" data-id="${escape(record.id)}">
      <input name="observed" type="hidden" value="${escape(observation)}">
      <input name="marked" type="hidden" value="${escape(JSON.stringify(marked))}">
      <input name="note" type="hidden" value="${escape(note)}">
      <input name="basis" type="hidden" value="${escape(basis)}">
      ${ai ? '<input name="aiReviewed" type="hidden" value="yes">' : ""}
      <label class="field">家长确认<select name="cause">${causeOptions(cause)}</select></label>
      <div class="actions"><button class="button primary">确认并看练习</button><button class="button secondary" type="submit" name="later" value="yes">记录观察，稍后确认</button></div>
    </form>`);
}

async function submitForm(event) {
  const form = event.target.closest("form[data-form]");
  if (!form) return;
  event.preventDefault();
  if (pending) return;
  const data = new FormData(form, event.submitter);
  const id = form.dataset.id;
  const record = findRecord(id);
  const section = form.dataset.form;
  if (section === "search") { await searchSources(data); return; }
  pending = true;
  const submitter = event.submitter;
  if (submitter) submitter.disabled = true;
  try {
    if (section === "child") {
      const name = String(data.get("name")).trim();
      if (!name) throw new Error("请输入孩子的称呼。");
      const item = { id: uid(), name, grade: String(data.get("grade")) };
      await save(draft => { draft.children.push(item); });
      selected = item.id;
      localStorageValue("reader", selected);
      dialog.close();
      render();
      flash("档案已建立。");
      if (id === "capture") captureDialog();
    } else if (section === "child-edit") {
      const name = String(data.get("name")).trim();
      if (!name) throw new Error("请输入孩子的称呼。");
      await save(draft => Object.assign(draft.children.find(row => row.id === id), { name, grade: String(data.get("grade")) }));
      dialog.close();
      render();
    } else if (section === "capture") {
      if (id && !record) throw new Error("这道错题已不存在。");
      let photo = data.get("clearPhoto") ? "" : record?.photo || "";
      const file = pickedPhoto(data);
      if (file?.size) photo = await fileAsData(file);
      const stem = String(data.get("stem")).trim();
      const work = String(data.get("work")).trim();
      if (!stem && !photo) throw new Error("拍一张照片或填写题干后，就可以保存。");
      const customTopic = String(data.get("customTopic")).trim();
      const grade = String(data.get("studyGrade"));
      const subject = model.normalizeSubject(String(data.get("subject") || "数学").trim() || "数学");
      const book = String(data.get("book") || "").trim();
      const knownBook = model.senior.booksFor(subject).includes(book) ? book : "";
      const topic = data.get("topic") === "auto" ?
        (customTopic ? "other" : model.topicFor(stem, grade, subject, knownBook)) : String(data.get("topic"));
      const item = record ? { ...record, stem, work, photo, topic, customTopic } : newRecord(selected, stem, work, topic, customTopic, photo);
      if (record && photo !== record.photo) item.cleanPhoto = "";
      for (const key of ["unit", "questionType", "answer"]) item[key] = String(data.get(key) || "").trim();
      if (form.generatedAnswer && item.answer === form.generatedAnswer.value) {
        const original = form.generatedAnswer.input;
        const now = answerSnapshot(form, record);
        if (Object.keys(original).some(key => key !== "answer" && original[key] !== now[key])) {
          throw Error("题目或图片已变更，请重新解题，或清空草稿再保存。");
        }
        item.answerSource = original.image ? original.source : "text";
      } else if (item.answer !== record?.answer) {
        delete item.answerSource;
      } else if (record?.answerSource && (record.stem !== stem || record.work !== work ||
          record.photo !== photo || record.subject !== subject || recordGrade(record) !== grade)) {
        if (!confirm("原题或作答已变更。清除旧 AI 解析并保存？")) return;
        item.answer = "";
        delete item.answerSource;
      }
      item.studyGrade = grade;
      item.subject = subject;
      item.book = book || model.topics[topic].book || "";
      item.tags = model.normalizeTags(data.get("tags"));
      const cause = String(data.get("classification") || "unknown");
      if (record && (record.topic !== topic || record.customTopic !== customTopic) && item.confirmed && cause !== "unknown") {
        item.confirmedAt = Date.now();
      }
      learning.classify(item, cause, "manual");
      await save(draft => {
        if (record) draft.records[draft.records.findIndex(row => row.id === id)] = item;
        else draft.records.unshift(item);
      });
      dialog.close();
      navigate("record/" + item.id);
      flash(record ? "原题已更新。" : "已保存。可以现在重做，也可以稍后回来。");
    } else if (section === "record-classify" && record) {
      await changeRecord(id, item => learning.classify(item, String(data.get("cause")), "manual"));
      dialog.close();
      render();
      flash("已保存错因分类。");
    } else if (section === "book-classify") {
      const ids = new Set(filteredBook().filter(item => bookSelection.has(item.id)).map(item => item.id));
      if (!ids.size) return;
      await save(draft => draft.records.forEach(item => {
        if (ids.has(item.id)) learning.classify(item, String(data.get("cause")), "batch");
      }));
      bookSelection.clear();
      render();
      flash("已分类 " + ids.size + " 道错题。");
    } else if (section === "learning-review" && child()?.id === id) {
      const text = String(data.get("review") || "").trim();
      if (!text || text.length > 1200) throw new Error("请填写 1,200 字以内的复盘内容。");
      await save(draft => {
        const profile = draft.children.find(row => row.id === id);
        profile.learningReviews = [...(profile.learningReviews || []), { at: Date.now(), text }].slice(-12);
      });
      dialog.close();
      render();
      flash("阶段复盘已保存。");
    } else if (section === "learning-settings" && child()?.id === id) {
      await save(draft => { draft.children.find(row => row.id === id).aiMemory = data.has("aiMemory"); });
      render();
      flash("已保存学习日志设置。");
    } else if (section === "tags" && record) {
      await changeRecord(id, item => { item.tags = model.normalizeTags(data.get("tags")); });
      dialog.close();
      render();
      flash("标签已保存。");
    } else if (section === "diagnose" && record) {
      diagnoseDialog(record, data, data.get("useAi") ? aiDrafts.get(form) : null);
    } else if (section === "confirm" && record) {
      const cause = String(data.get("cause"));
      const hasEvidence = data.get("observed") !== "unsure" || JSON.parse(data.get("marked")).some(Boolean) || data.get("note") || data.get("aiReviewed");
      if (!data.get("later") && !hasEvidence) throw new Error("先选一条重做观察，或记下一句孩子的作答。");
      await changeRecord(id, item => {
        item.confirmed = !data.get("later");
        if (item.confirmed) item.confirmedAt = Date.now();
        item.cause = cause;
        item.observation = String(data.get("observed"));
        item.marked = JSON.parse(data.get("marked"));
        item.note = String(data.get("note"));
        item.basis = String(data.get("basis"));
        learning.remember(item, record, data.get("aiReviewed") ? "ai" : "diagnosis");
      });
      dialog.close();
      render();
      flash(data.get("later") ? "已保存观察。" : "已记录判断。");
    } else if (["practice", "external-practice"].includes(section) && record) {
      const plan = model.planFor(record);
      if (!["targeted", "transfer"].includes(plan.phase) || !plan.current) throw new Error("请在复查日回来完成这道题。");
      const phase = plan.phase;
      const link = section === "external-practice" ? record.links.find(item => item.id === data.get("link")) : null;
      if (section === "external-practice" && !link) throw new Error("这条题源已不存在。");
      if (phase === "transfer" && link && record.attempts.some(a => a.sourceUrl === link.url)) throw new Error("复查需要换一道之前没做过的题。");
      const question = link ? null : model.practiceFor(record);
      const help = data.get("help");
      const answer = data.get("answer");
      const right = question ? answer !== "stuck" && Number(answer) === question.correct : help !== "stuck";
      const result = !right ? "retry" : help === "yes" ? "helped" : "independent";
      const details = { note: data.get("work"), confidence: data.get("confidence"), reference: data.get("reference"),
        question, explain: question?.explain, sourceTitle: link?.title, sourceUrl: link?.url };
      await changeRecord(id, item => item.attempts.push(model.practiceAttempt(item, result, details, Date.now(), exampleMode)));
      render();
      flash(result === "retry" ? "已记下卡点，可以再练这一步。" : result === "helped" && phase === "transfer" ? "已记下提示；下次再独立试试。" : "练习结果已保存。");
    } else if (section === "link" && record) {
      const url = String(data.get("url")).trim();
      if (!model.sourceFor(url)) throw new Error("请选择题源页面列出的机构官网 HTTPS 链接。");
      const title = String(data.get("title")).trim();
      if (!title) throw new Error("请输入题源标题。");
      if (record.links.some(item => item.url === url)) throw new Error("这条链接已经收藏过。");
      await changeRecord(id, item => { item.links.push({ id: uid(), url, title, note: String(data.get("note")).trim() }); });
      dialog.close();
      render();
      flash("已收藏到这道错题。");
    } else if (section === "mobile") {
      const file = data.get("file");
      if (file.size > 125 * 1024 * 1024) throw new Error("请使用 125 MB 内的备份。");
      const mobile = JSON.parse(await file.text());
      let count;
      await save(draft => { count = mergeMobile(draft, mobile); });
      selected ||= state.children[0]?.id || "";
      dialog.close();
      navigate("home");
      flash("已合并 " + count + " 道手机错题。");
    } else if (section === "restore") {
      const file = data.get("file");
      if (file.size > 125 * 1024 * 1024) throw new Error("备份文件超过 125 MB，无法在此导入。");
      let parsed;
      try { parsed = JSON.parse(await file.text()); } catch { throw new Error("备份文件不是有效的 JSON。"); }
      parsed = model.validateNotebook(await legacyImport(parsed));
      await save(draft => { draft.children = parsed.children; draft.records = parsed.records; draft.extra = parsed.extra; });
      selected = state.children[0]?.id || "";
      localStorageValue("reader", selected);
      dialog.close();
      navigate("home");
      flash("已恢复 " + parsed.records.length + " 道错题。");
    }
  } catch (error) {
    flash(error.message || "操作未完成，请重试。");
  } finally {
    pending = false;
    if (submitter) submitter.disabled = false;
  }
}

async function requestAi(input) {
  if (location.protocol === "file:") {
    throw new Error("请启动本地服务。Windows 双击 start-windows.cmd，Mac 双击启动错题本.command。");
  }
  const learningContext = child()?.aiMemory && ["diagnose", "variant", "summary", "explain", "learningReview"].includes(input.task) ?
    learning.context(records(), input.topic) : "";
  const resp = await fetch("/api/ai", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(learningContext ? { ...input, learningContext } : input),
    signal: AbortSignal.timeout(52000)
  });
  if (!resp.headers.get("content-type")?.includes("application/json")) {
    throw new Error("请从新版的本地服务打开工作台后重试。");
  }
  const data = await resp.json();
  if (!resp.ok || !data.result) throw new Error(data.error || "AI 没有返回可用结果。");
  return data.result;
}

async function assistWithAi(control, record, diagnoseMode) {
  const form = control.closest("form");
  const resultBox = form.querySelector(".ai-result");
  const data = new FormData(form);
  const marker = {};
  aiRequests.set(form, marker);
  control.disabled = true;
  resultBox.hidden = false;
  resultBox.textContent = diagnoseMode ? "正在检查作答线索…" : "正在识别题目和笔迹…";
  aiDrafts.delete(form);
  try {
    let input;
    if (diagnoseMode) {
      input = { task: "diagnose", image: data.has("includeImage") ? record.photo : "", stem: record.stem, work: record.work, topic: record.topic,
        grade: recordGrade(record), subject: record.subject, book: recordBook(record), ...observationData(record, data) };
    } else {
      const photo = pickedPhoto(data);
      const image = photo?.size ? await fileAsData(photo) : data.get("clearPhoto") ? "" : record?.photo || "";
      if (!image) throw new Error("请先选择一张试卷照片。");
      input = { task: "recognize", image, grade: String(data.get("studyGrade")), subject: String(data.get("subject")) };
    }
    if (!form.isConnected || aiRequests.get(form) !== marker || (!diagnoseMode && !dialog.open)) return;
    const draft = await requestAi(input);
    if (!form.isConnected || aiRequests.get(form) !== marker || (!diagnoseMode && !dialog.open)) return;
    aiDrafts.set(form, draft);
    if (diagnoseMode) {
      resultBox.innerHTML = `<p><strong>${model.causes[draft.cause].label}</strong></p>
        <p>${escape(draft.basis)}</p><p>可以这样问孩子：${escape(draft.followUp)}</p>
        <label class="ai-check"><input type="checkbox" name="useAi" value="yes"> 将此建议带入家长确认</label>`;
    } else {
      resultBox.innerHTML = `<p><strong>AI 识图草稿</strong></p>
        <p class="preserve">${escape(draft.stem || "题干未识别清楚。")}</p>
        <p class="preserve">孩子的作答：${escape(draft.work || "未识别到清楚的笔迹。")}</p>
        ${draft.caveat ? `<p class="meta">${escape(draft.caveat)}</p>` : ""}
        ${draft.stem || draft.work ? act("填入表单供核对", "ai-fill", "", "quiet") : ""}`;
    }
  } catch (error) {
    if (aiRequests.get(form) === marker) {
      resultBox.textContent = error.name === "TimeoutError" ? "AI 响应超时，可以继续手动填写。" : error.message || "AI 暂不可用，可以继续手动填写。";
    }
  } finally { control.disabled = false; }
}

function fillAiDraft(control) {
  const form = control.closest("form");
  const draft = aiDrafts.get(form);
  if (!draft) return;
  for (const name of ["stem", "work"]) {
    const field = form.elements.namedItem(name);
    if (!field.value.trim() && draft[name]) field.value = draft[name];
  }
  if (form.elements.topic.value === "auto" && draft.topic !== "other" &&
    [...form.elements.topic.options].some(item => item.value === draft.topic)) {
    form.elements.topic.value = draft.topic;
    const book = model.topics[draft.topic]?.book;
    if (book && !form.elements.book.value.trim()) form.elements.book.value = book;
  }
  flash("已补入空白项，请核对题干和笔迹后保存。");
}

function pickedPhoto(data) {
  const camera = data.get("camera");
  return camera?.size ? camera : data.get("photo");
}

function invalidateAiDraft(field) {
  const form = field.closest("form");
  const name = field.name;
  const updatesDiagnosis = form?.dataset.form === "diagnose" && ["observation", "probe0", "probe1", "note", "includeImage"].includes(name);
  const updatesPhoto = form?.dataset.form === "capture" && ["photo", "camera", "clearPhoto", "studyGrade", "subject"].includes(name);
  if (updatesPhoto || (form?.dataset.form === "capture" && ["stem", "work", "answer", "imageSource", "topic"].includes(name))) {
    form.querySelector(".solution").hidden = true;
  }
  if ((!updatesDiagnosis && !updatesPhoto) || !aiRequests.has(form)) return;
  aiRequests.delete(form);
  aiDrafts.delete(form);
  const resultBox = form.querySelector(".ai-result");
  resultBox.textContent = "";
  resultBox.hidden = true;
}

function changeRecord(id, callback) {
  return save(draft => { callback(draft.records.find(item => item.id === id)); });
}

async function searchSources(data) {
  const needle = Object.fromEntries(["topic", "cause", "grade"].map(name => [name, String(data.get(name))]));
  const run = ++sourceRun;
  sourceData = { ...sourceData, ...needle, status: "busy", results: [], message: "" };
  render();
  try {
    if (location.protocol === "file:") throw new Error("双击打开时可用下方的官网检索。要在页面内返回结果，请启动本地服务并配置搜索 Key。");
    const params = new URLSearchParams(needle);
    const resp = await fetch("/api/sources?" + params, { signal: AbortSignal.timeout(16000) });
    if (!resp.headers.get("content-type")?.includes("application/json")) throw new Error("请通过本地服务打开，或使用下方的官网检索。");
    const data = await resp.json();
    if (!resp.ok) throw new Error(data.error || "在线服务暂时不可用。");
    if (run !== sourceRun) return;
    sourceData.results = (data.results || []).filter(item => typeof item.title === "string" && model.sourceFor(item.url) === item.site);
    sourceData.message = sourceData.results.length ? data.partial ? "部分站点暂未返回结果，以下是可用来源。" : "" : "没有找到匹配的官方网页，可试试下方的定向检索。";
  } catch (error) {
    if (run !== sourceRun) return;
    sourceData.message = error.name === "TimeoutError" ? "检索超时，可以使用下方的官网检索。" : error.message;
  } finally {
    if (run === sourceRun) {
      sourceData.status = "";
      if (location.hash === "#sources") render();
    }
  }
}

async function clickAction(event) {
  const control = event.target.closest("[data-action]");
  if (!control || pending) return;
  const id = control.dataset.id;
  const record = findRecord(id);
  const action = control.dataset.action;
  if (action === "ai-recognize" || action === "ai-diagnose") {
    if (action !== "ai-diagnose" || record) await assistWithAi(control, record, action === "ai-diagnose");
    return;
  }
  if (action === "ai-fill") { fillAiDraft(control); return; }
  if (action.startsWith("extra-")) { await extraAction(action.slice(6), control, id, record); return; }
  try {
    if (action === "capture") captureDialog(record);
    if (action === "record-tags" && record) tagsDialog(record);
    if (action === "preview" && record) classifyDialog(record, true);
    if (action === "classify" && record) classifyDialog(record);
    if (action === "open-record" && record) { dialog.close(); navigate("record/" + record.id); }
    if (action === "select-visible") {
      const visible = filteredBook();
      const clear = visible.every(item => bookSelection.has(item.id));
      for (const item of visible) {
        if (clear) bookSelection.delete(item.id);
        else bookSelection.add(item.id);
      }
      refreshBookRows(false);
    }
    if (action === "book-more") {
      const previousLimit = bookLimit;
      bookLimit += bookPageSize;
      refreshBookRows(false);
      document.querySelectorAll(".mistake-title")[previousLimit]?.focus();
    }
    if (action === "filter-cause") {
      resetBookFilters();
      bookCause = id === "unknown" ? "pending" : id;
      navigate("book");
    }
    if (action === "review-learning") await draftLearningReview(control);
    if (action === "export-learning" && child()) {
      saveDownload(learning.markdown(child(), records()), "learning-log-" + child().id + ".md", "text/markdown;charset=utf-8");
      flash("已导出当前孩子的学习日志。");
    }
    if (action === "add-tag-field") {
      const field = control.closest("form")?.elements.tags;
      if (field) field.value = model.normalizeTags([...model.normalizeTags(field.value), id]).join("，");
    }
    if (action === "filter-tag") {
      resetBookFilters();
      bookTag = tagCounts().find(item => tagKey(item.name) === tagKey(id))?.name || id;
      navigate("book");
    }
    if (action === "clear-filters") { resetBookFilters(); render(); }
    if (action === "print-filtered") usePrint(filteredBook().map(item => item.id));
    if (action === "add-child") childDialog();
    if (action === "edit-child") editChildDialog();
    if (action === "backup") backupDialog();
    if (action === "share") shareDialog();
    if (action === "pair-code" || action === "pair-revoke") await pairCode(action === "pair-revoke");
    if (action === "share-import" && syncRole === "host" && state.revision === 0 && localSnapshot?.children.length) {
      pending = true;
      await save(draft => { draft.children = localSnapshot.children; draft.records = localSnapshot.records; draft.extra = localSnapshot.extra; });
      reconcileChild();
      dialog.close();
      render();
      flash("已复制旧档案，可以开始配对。");
    }
    if (action === "close") dialog.close();
    if (action === "export") download();
    if (action === "demo") {
      lastChild = selected;
      exampleMode = true;
      example = makeExample(id === "high");
      selected = exampleId;
      resetBookFilters();
      sourceData = sourceDefaults();
      render();
    }
    if (action === "exit-demo") {
      exampleMode = false;
      selected = lastChild;
      resetBookFilters();
      sourceRun++;
      sourceData = sourceDefaults();
      navigate("home");
    }
    if (action === "find-sources") {
      sourceRun++;
      sourceData = sourceDefaults(id);
      navigate("sources");
    }
    if (action === "save-link" && record) linkDialog(id);
    if (action === "result-link") {
      const [key, index] = id.split("/");
      const result = sourceData.results[Number(index)];
      if (findRecord(key) && result) linkDialog(key, result);
    }
    if (action === "rediagnose" && record) {
      pending = true;
      await changeRecord(id, item => { item.confirmed = false; learning.remember(item, record, "diagnosis"); });
      render();
    }
    if (action === "remove-link") {
      const [key, link] = id.split("/");
      if (!findRecord(key)) return;
      pending = true;
      await changeRecord(key, item => { item.links = item.links.filter(row => row.id !== link); });
      render();
      flash("已移除题源。");
    }
    if (action === "delete" && record) {
      showDialog("删除这道错题？", `<p>${escape(shortName(record))}</p><p class="subtle">这道错题的诊断、练习记录和收藏会一并删除。</p>
        <div class="actions">${act("取消", "close")}${act("确认删除", "delete-confirmed", id, "quiet danger")}</div>`);
    }
    if (action === "delete-confirmed" && record) {
      pending = true;
      await save(draft => { draft.records = draft.records.filter(item => item.id !== id); });
      dialog.close();
      navigate("book");
      flash("已删除错题。");
    }
  } catch (error) { flash(error.message); }
  finally { pending = false; }
}

document.addEventListener("click", clickAction);
document.addEventListener("submit", submitForm);
document.addEventListener("input", event => {
  invalidateAiDraft(event.target);
  if (event.target.id === "book-query") {
    bookFilter = event.target.value;
    refreshBookRows();
  }
});
document.addEventListener("change", async event => {
  const target = event.target;
  if (target.dataset.bookPick) {
    if (target.checked) bookSelection.add(target.dataset.bookPick);
    else bookSelection.delete(target.dataset.bookPick);
    updateBookSelection();
    return;
  }
  if (target === childSelect && !pending) {
    if (location.hash === "#batch") readBatchDraft();
    selected = target.value;
    resetBookFilters();
    localStorageValue("reader", selected);
    sourceRun++;
    sourceData = sourceDefaults();
    navigate("home");
  }
  if (target.id === "book-phase") {
    bookPhase = target.value;
    refreshBookRows();
  }
  if (target.id === "book-subject") {
    bookSubject = target.value;
    refreshBookRows();
  }
  if (["book-tag", "book-volume", "book-cause"].includes(target.id)) {
    if (target.id === "book-tag") bookTag = target.value;
    if (target.id === "book-volume") bookEditionUnit = target.value;
    if (target.id === "book-cause") bookCause = target.value;
    refreshBookRows();
  }
  if (["capture-grade", "capture-subject", "capture-book"].includes(target.id)) {
    refreshCaptureTopics(target.form, target.id === "capture-subject");
  }
  if (target.id === "capture-topic") {
    const book = model.topics[target.value]?.book;
    if (book) target.form.elements.book.value = book;
  }
  if (["source-topic", "source-cause", "source-grade"].includes(target.id)) {
    sourceRun++;
    sourceData = { ...sourceData, [target.name]: target.value, results: [], message: "", status: "" };
    if (target.id === "source-grade" && !model.topicRows(sourceData.grade).some(([key]) => key === sourceData.topic)) {
      sourceData.topic = model.isSenior(sourceData.grade) ? "hsFunction" : "fraction";
    }
    render();
    document.getElementById(target.id)?.focus();
  }
  if (["capture-image", "capture-camera"].includes(target.id) && target.files.length) {
    const other = document.querySelector(target.id === "capture-camera" ? "#capture-image" : "#capture-camera");
    if (other) other.value = "";
    try {
      const file = target.files[0];
      const image = await fileAsData(file, true);
      if (!target.isConnected || target.files[0] !== file) return;
      const preview = document.querySelector("#capture-preview");
      preview.querySelector("img").src = image;
      preview.hidden = false;
    } catch (error) { flash(error.message); }
  }
});
window.addEventListener("hashchange", async () => {
  readBatchDraft();
  if (syncRole === "guest" && location.hash.startsWith("#pair/")) await syncInitialize();
  render();
  main.focus({ preventScroll: true });
  window.scrollTo(0, 0);
});

(async function load() {
  try {
    db = await openDb();
    state = await readDb();
  } catch {
    flash("浏览器存储不可用。可先试用演示，或用本地服务打开工作台。");
  }
  await syncInitialize();
  reconcileChild();
  sourceData = sourceDefaults();
  document.querySelector("#date").textContent = new Intl.DateTimeFormat("zh-CN", { month: "long", day: "numeric", weekday: "short" }).format(new Date());
  render();
})();
