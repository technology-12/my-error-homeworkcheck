"use strict";

const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const { randomBytes } = require("node:crypto");
const { validateNotebook } = require("./model.js");

const limit = 128 * 1024 * 1024;
const starter = () => ({ schema: 1, revision: 0, children: [], records: [] });
const freshToken = () => randomBytes(16).toString("base64url");

function lanAddresses() {
  const rows = Object.values(os.networkInterfaces()).flat();
  return [...new Set(rows.filter(row => row && row.family === "IPv4" && !row.internal &&
    /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(row.address)).map(row => row.address))];
}

function loopback(address) { return ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(address); }
function sameOrigin(req) { return req.headers.origin === "http://" + req.headers.host; }

async function read(req, max) {
  let length = 0;
  let tooLarge = Number(req.headers["content-length"]) > max;
  const chunks = [];
  for await (const value of req) {
    length += value.length;
    if (length > max) tooLarge = true;
    if (!tooLarge) chunks.push(value);
  }
  if (tooLarge) throw new HouseholdError(413, "数据超出 128 MB，请先保存备份或缩小照片。");
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8")); }
  catch { throw new HouseholdError(400, "提交格式无效。"); }
}

class HouseholdError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

function createHousehold(file, addresses = lanAddresses) {
  let notebook;
  let inOrder = Promise.resolve();
  const sessions = new Map();
  let invite;
  const serialize = run => {
    const next = inOrder.then(run);
    inOrder = next.catch(() => {});
    return next;
  };
  async function load() {
    if (notebook) return notebook;
    try {
      notebook = validateNotebook(JSON.parse(await fs.readFile(file, "utf8")));
    } catch (err) {
      if (err.code !== "ENOENT") throw new HouseholdError(500, "家庭错题文件无法读取。请保留该文件并通过备份恢复。");
      notebook = starter();
    }
    return notebook;
  }
  async function put(incoming) {
    return serialize(async () => {
      const current = await load();
      if (incoming?.revision !== current.revision) throw new HouseholdError(409, "另一台设备刚更新了错题，请检查保留的输入后重新保存。");
      const result = validateNotebook(incoming);
      result.revision++;
      await fs.mkdir(path.dirname(file), { recursive: true });
      const temp = file + "." + freshToken() + ".tmp";
      try {
        await fs.writeFile(temp, JSON.stringify(result), { encoding: "utf8", flag: "wx" });
        await fs.rename(temp, file);
      } finally { await fs.rm(temp, { force: true }).catch(() => {}); }
      notebook = result;
      return { revision: result.revision };
    });
  }
  function trusted(req) {
    if (loopback(req.socket.remoteAddress)) return true;
    const token = (req.headers.cookie || "").match(/(?:^|;\s*)jtyf_pair=([A-Za-z0-9_-]{22})(?:;|$)/)?.[1];
    return Boolean(token && sessions.get(token) > Date.now());
  }
  async function handle(req, res, url, json) {
    const host = loopback(req.socket.remoteAddress);
    const isPost = req.method === "POST" && sameOrigin(req) && /^application\/json(?:\s*;|\s*$)/i.test(req.headers["content-type"] || "");
    if (url.pathname === "/api/household/info" && req.method === "GET") {
      return json(res, 200, { enabled: true, role: host ? "host" : trusted(req) ? "paired" : "guest" });
    }
    if (url.pathname === "/api/household/pair" && isPost) {
      const body = await read(req, 1024);
      if (!invite || invite.expires <= Date.now() || body?.token !== invite.token) {
        throw new HouseholdError(403, "配对码无效、已使用或已过期。请在电脑上生成新码。");
      }
      invite = undefined;
      const token = freshToken();
      for (const [id, expires] of sessions) if (expires <= Date.now()) sessions.delete(id);
      sessions.set(token, Date.now() + 12 * 60 * 60 * 1000);
      res.setHeader("Set-Cookie", "jtyf_pair=" + token + "; Path=/; HttpOnly; SameSite=Strict; Max-Age=43200");
      return json(res, 200, { paired: true });
    }
    if (url.pathname === "/api/household/invite" && isPost && host) {
      const body = await read(req, 1024);
      if (body?.revoke) { sessions.clear(); invite = undefined; return json(res, 200, { revoked: true }); }
      invite = { token: freshToken(), expires: Date.now() + 5 * 60 * 1000 };
      const port = new URL("http://" + req.headers.host).port;
      const urls = addresses().map(ip => "http://" + ip + (port ? ":" + port : "") + "/#pair/" + invite.token);
      return json(res, 200, { urls, expires: invite.expires });
    }
    if (!trusted(req)) throw new HouseholdError(403, "请先扫描电脑生成的配对二维码。");
    if (url.pathname === "/api/household/state" && req.method === "GET") {
      const data = await serialize(load);
      return json(res, 200, { revision: data.revision, data: String(data.revision) === url.searchParams.get("after") ? null : data });
    }
    if (url.pathname === "/api/household/state" && isPost) {
      const data = await read(req, limit);
      return json(res, 200, await put(data));
    }
    throw new HouseholdError(404, "同步接口不存在。");
  }
  return { handle, trusted, addresses };
}

module.exports = { createHousehold, lanAddresses, loopback, HouseholdError };
