// lib/workbench.mjs —— 把 public/ 的网页工作台挂到 DSH 宿主自己的 webServer 上
// 同源、不占用 4789、不用记住端口；4789（bin/serve.mjs）那条路照旧可用。
// 三条前缀路由：
//   /post-draft/workbench/*   静态页（只读 public/，防路径穿越）
//   /post-draft/media/*       卡片图（只读数据目录的 media/）
//   /post-draft/api/*         工作台依赖的接口，复用 lib/server.mjs 的 handleApi（与 4789 同一份实现）
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { MEDIA_DIR, loadConfig } from "./store.mjs";
import { handleApi } from "./server.mjs";

export const WORKBENCH_PATH = "/post-draft/workbench";
export const WORKBENCH_MEDIA_PATH = "/post-draft/media";
export const WORKBENCH_API_PATH = "/post-draft/api";

const PUBLIC_DIR = path.resolve(fileURLToPath(new URL("../public", import.meta.url)));

// 与 lib/server.mjs 的 MIME 表保持一致（那边是 4789 用的，这里是宿主用的）
const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml; charset=utf-8",
  ".png": "image/png",
  ".json": "application/json; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
  ".txt": "text/plain; charset=utf-8"
};

function notFound(res) {
  res.writeHead(404, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" });
  res.end("not found");
}

function methodAllowed(req) {
  const method = String(req.method || "GET").toUpperCase();
  return method === "GET" || method === "HEAD";
}

function methodNotAllowed(res) {
  res.writeHead(405, { allow: "GET, HEAD", "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" });
  res.end("method not allowed");
}

// 规范化后必须仍在 root 里（词法层面）；符号链接再用 realpath 复核一次
function insideRoot(root, candidate) {
  const rel = path.relative(root, candidate);
  if (rel === "") return true;
  if (rel === ".." || rel.indexOf(".." + path.sep) === 0 || path.isAbsolute(rel)) return false;
  return true;
}

// sub 是 "/post-draft/workbench" 之后的部分（"/"、"/app.js"、"/../config.json"…）
export function resolvePublicFile(sub) {
  let decoded = "";
  try { decoded = decodeURIComponent(String(sub || "")); } catch (e) { return null; }
  if (decoded.indexOf("\0") !== -1) return null;
  const rel = decoded.replace(/^\/+/, "");
  const target = rel === "" ? path.join(PUBLIC_DIR, "index.html") : path.resolve(PUBLIC_DIR, rel);
  if (!insideRoot(PUBLIC_DIR, target)) return null;
  let real;
  try { real = fs.realpathSync(target); } catch (e) { return null; }
  if (!insideRoot(fs.realpathSync(PUBLIC_DIR), real)) return null;
  try { if (!fs.statSync(real).isFile()) return null; } catch (e) { return null; }
  return real;
}

function sendFile(req, res, file) {
  const method = String(req.method || "GET").toUpperCase();
  const type = MIME[path.extname(file).toLowerCase()] || "application/octet-stream";
  let body;
  try { body = fs.readFileSync(file); } catch (e) { return notFound(res); }
  res.writeHead(200, {
    "content-type": type,
    "cache-control": "no-store",
    "content-length": String(body.length)
  });
  res.end(method === "HEAD" ? undefined : body);
}

function workbenchHandler(req, res) {
  if (!methodAllowed(req)) return methodNotAllowed(res);
  const url = new URL(req.url || "/", "http://127.0.0.1");
  const pathname = url.pathname;
  // URL 解析会把 "/post-draft/workbench/../../x" 规范化成别的前缀；这里不假设宿主一定按前缀匹配
  if (pathname !== WORKBENCH_PATH && pathname.indexOf(WORKBENCH_PATH + "/") !== 0) return notFound(res);
  // 缺尾斜杠时先跳到带斜杠的地址，否则页面里的相对路径（style.css / app.js）会解析到上一层
  if (pathname === WORKBENCH_PATH) {
    const location = WORKBENCH_PATH + "/" + (url.search || "");
    res.writeHead(302, { location: location, "cache-control": "no-store" });
    return res.end();
  }
  const sub = pathname.slice(WORKBENCH_PATH.length);
  const file = resolvePublicFile(sub);
  if (!file) return notFound(res);
  return sendFile(req, res, file);
}

function mediaHandler(req, res) {
  if (!methodAllowed(req)) return methodNotAllowed(res);
  const url = new URL(req.url || "/", "http://127.0.0.1");
  // 只认文件名，目录部分一律丢掉——卡片图都平铺在 media/ 下
  const name = path.basename(url.pathname);
  if (!name || name === "." || name === "..") return notFound(res);
  const target = path.join(MEDIA_DIR, name);
  if (!insideRoot(MEDIA_DIR, target)) return notFound(res);
  let real;
  try { real = fs.realpathSync(target); } catch (e) { return notFound(res); }
  if (!insideRoot(fs.realpathSync(MEDIA_DIR), real)) return notFound(res);
  try { if (!fs.statSync(real).isFile()) return notFound(res); } catch (e) { return notFound(res); }
  return sendFile(req, res, real);
}

async function apiHandler(req, res) {
  const url = new URL(req.url || "/", "http://127.0.0.1");
  // 同静态页：URL 规范化可能把路径挪出这个前缀，不假设宿主一定匹配到我们
  if (url.pathname !== WORKBENCH_API_PATH && url.pathname.indexOf(WORKBENCH_API_PATH + "/") !== 0) return notFound(res);
  const rest = url.pathname.slice(WORKBENCH_API_PATH.length);
  // handleApi 只读传进去的 URL（pathname + searchParams），所以这里改写一份副本即可，不动 req.url
  const mapped = new URL(url.href);
  mapped.pathname = "/api" + (rest || "/");
  try {
    await handleApi(req, res, mapped, loadConfig());
  } catch (e) {
    if (res.headersSent) { res.destroy(); return; }
    res.writeHead(500, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
    res.end(JSON.stringify({ ok: false, error: String(e && e.message ? e.message : e) }));
  }
}

// 供 web-api.mjs 的 routes() 展开；kind 用 "prefix"（DSH webServer 支持，按最长前缀匹配）
export function workbenchRoutes() {
  return [
    { kind: "prefix", path: WORKBENCH_PATH, handler: workbenchHandler },
    { kind: "prefix", path: WORKBENCH_MEDIA_PATH, handler: mediaHandler },
    { kind: "prefix", path: WORKBENCH_API_PATH, handler: apiHandler }
  ];
}
