"use strict";
// The portable launcher owns this process. Never stop another listener by PID.
const fs = require("node:fs");
const path = require("node:path");
const parent = Number(process.argv[2]);
if (process.platform === "darwin" && parent) {
  // A pipe closes even on SIGKILL. Also check ppid in case a descriptor was inherited.
  process.stdin.on("end", () => process.exit(0)).resume();
  setInterval(() => { if (process.ppid !== parent) process.exit(0); }, 500).unref();
}
const { createServer } = require("./output/server");
const server = createServer();
const port = 8765;
let attempts = 0;
function listen() { server.listen(port, "127.0.0.1"); }
server.on("error", err => {
  if (err.code === "EADDRINUSE" && attempts++ < 8) return setTimeout(listen, 200);
  process.exit(err.code === "EADDRINUSE" ? 20 : err.code === "EACCES" ? 21 : 22);
});
server.once("listening", () => process.stdout.write("READY\n"));
if (!["index.html","app.js","style.css"].every(name =>
  fs.existsSync(path.join(__dirname,"output",name)))) process.exit(23);
listen();
