"use strict";

const http = require("node:http");
const fs = require("node:fs/promises");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { causes, topics, grades, sources, sourceQuery, domainsMatch, sourceSites } = require("./model.js");
const deepseek = require("./deepseek.js");
const { createHousehold, lanAddresses } = require("./household.js");

const assets = new Map([
  ["/", ["index.html", "text/html; charset=utf-8"]],
  ["/index.html", ["index.html", "text/html; charset=utf-8"]],
  ["/style.css", ["style.css", "text/css; charset=utf-8"]],
  ["/model.js", ["model.js", "text/javascript; charset=utf-8"]],
  ["/highschool-science.js", ["highschool-science.js", "text/javascript; charset=utf-8"]],
  ["/highschool.js", ["highschool.js", "text/javascript; charset=utf-8"]],
  ["/learning-path.js", ["learning-path.js", "text/javascript; charset=utf-8"]],
  ["/app.js", ["app.js", "text/javascript; charset=utf-8"]],
  ["/qr.js", ["qr.js", "text/javascript; charset=utf-8"]],
  ["/extras.js", ["extras.js", "text/javascript; charset=utf-8"]]
]);

function json(res, status, value) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(value));
}

function tidy(value, limit) {
  return String(value || "").replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim().slice(0, limit);
}

async function searchSite(key, params, apiKey, fetcher) {
  const q = sourceQuery(params.topic, params.cause, params.grade, key);
  const query = new URLSearchParams({ q, count: "5", safesearch: "strict", text_decorations: "false" });
  if (key !== "oecd") query.set("search_lang", "zh-hans");
  const response = await fetcher("https://api.search.brave.com/res/v1/web/search?" + query, {
    headers: { Accept: "application/json", "X-Subscription-Token": apiKey },
    signal: AbortSignal.timeout(10000)
  });
  if (!response.ok) throw new Error("搜索服务暂不可用");
  const result = await response.json();
  const rows = Array.isArray(result.web?.results) ? result.web.results : [];
  return rows.filter(row => typeof row?.url === "string" && row.url.length <= 1500 && domainsMatch(row.url, sources[key].domain))
    .slice(0, 3).map(row => ({
      site: key, title: tidy(row.title, 125) || sources[key].title, url: row.url, description: tidy(row.description, 250)
    }));
}

function createServer({ apiKey = process.env.BRAVE_SEARCH_API_KEY, fetcher = fetch,
  aiKey = deepseek.readKey(), aiFetcher = fetch, household = null } = {}) {
  let aiBusy = false;
  return http.createServer(async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("Content-Security-Policy", "default-src 'self'; connect-src 'self' data:; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
    const host = req.headers.host || "";
    const fromLan = household?.addresses().includes(host.replace(/:\d{1,5}$/, ""));
    if (!/^(127\.0\.0\.1|localhost)(:\d{1,5})?$/i.test(host) && !fromLan) {
      return json(res, 403, { error: "请使用本机地址打开。" });
    }
    let url;
    try { url = new URL(req.url, "http://localhost"); }
    catch { return json(res, 400, { error: "请求地址无效。" }); }
    if (url.pathname.startsWith("/api/household/")) {
      if (!household) return json(res, 404, { error: "局域网共享尚未开启。" });
      try { return await household.handle(req, res, url, json); }
      catch (error) { return json(res, error.status || 500, { error: error.status ? error.message : "同步写入失败，请重试。" }); }
    }
    if (household && url.pathname.startsWith("/api/") && !household.trusted(req)) {
      return json(res, 403, { error: "请先与电脑配对。" });
    }
    if (url.pathname === "/api/ai") {
      if (req.method === "GET") return json(res, 200, { configured: Boolean(aiKey), model: deepseek.model });
      if (req.method !== "POST") return json(res, 405, { error: "请求方式不可用。" });
      if (req.headers.origin !== "http://" + host || !/^application\/json(?:\s*;|\s*$)/i.test(req.headers["content-type"] || "")) {
        return json(res, 403, { error: "请从本机错题本页面发送请求。" });
      }
      if (aiBusy) return json(res, 429, { error: "正在处理上一次 AI 请求，请等待完成。" });
      aiBusy = true;
      try {
        const input = await deepseek.readInput(req);
        const result = await deepseek.complete(input, aiKey, aiFetcher);
        return json(res, 200, { result });
      } catch (error) {
        return json(res, error.status || 502, { error: error instanceof deepseek.AiError ? error.message : "AI 请求未完成，请重试。" });
      } finally {
        aiBusy = false;
      }
    }
    if (req.method !== "GET") return json(res, 405, { error: "请求方式不可用。" });
    if (url.pathname === "/api/sources") {
      const params = Object.fromEntries(["topic", "cause", "grade"].map(key => [key, url.searchParams.get(key)]));
      if (!Object.hasOwn(topics, params.topic) || params.topic === "other" ||
        !Object.hasOwn(causes, params.cause) || !grades.includes(params.grade)) {
        return json(res, 400, { error: "请选择有效的年级、考点和卡点。" });
      }
      if (!apiKey) return json(res, 503, { error: "本地搜索尚未配置。可以从下方按站点检索，或按 README 配置页内搜索。" });
      const sites = sourceSites(params.grade, params.topic);
      const settled = await Promise.allSettled(sites.map(site => searchSite(site, params, apiKey, fetcher)));
      const good = settled.filter(item => item.status === "fulfilled");
      if (!good.length) return json(res, 502, { error: "搜索服务暂不可用，请检查 Key 或使用下方的站点检索。" });
      const results = [...new Map(good.flatMap(item => item.value).map(row => [row.url, row])).values()];
      return json(res, 200, { results, partial: good.length < sites.length });
    }
    const asset = assets.get(url.pathname);
    if (!asset) return json(res, 404, { error: "页面不存在。" });
    try {
      const bytes = await fs.readFile(path.join(__dirname, asset[0]));
      res.writeHead(200, { "Content-Type": asset[1] });
      res.end(bytes);
    } catch { json(res, 500, { error: "无法打开本地文件。" }); }
  });
}

if (require.main === module) {
  const port = Number(process.env.JIETI_PORT || 8765);
  const shared = process.argv.includes("--lan");
  const householdFile = process.env.JIETI_HOUSEHOLD_FILE || path.join(__dirname, ".runtime", "household.json");
  const app = createServer({ household: shared ? createHousehold(householdFile) : null });
  app.on("error", error => {
    console.error(error.code === "EADDRINUSE" ? "端口已占用，请设置 JIETI_PORT 后重试。" : error.message);
    process.exitCode = 1;
  });
  app.listen(port, shared ? "0.0.0.0" : "127.0.0.1", () => {
    const url = "http://127.0.0.1:" + app.address().port + "/";
    console.log("解题有方已启动：" + url);
    if (shared) console.log("家庭同步已开启。请在本机页面点「手机同步」生成二维码。可用地址：" + lanAddresses().join("、"));
    if (process.argv.includes("--open")) {
      const browser = process.platform === "win32"
        ? spawn("rundll32.exe", ["url.dll,FileProtocolHandler", url], { stdio: "ignore", windowsHide: true })
        : spawn(process.platform === "darwin" ? "open" : "xdg-open", [url], { stdio: "ignore" });
      browser.on("error", () => console.log("请在浏览器中打开 " + url));
      browser.unref();
    }
  });
}

module.exports = { createServer };
