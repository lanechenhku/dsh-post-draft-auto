// tests/workbench.test.mjs —— 网页工作台挂进 DSH 宿主（同源、不用 4789）
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "xdd-workbench-"));
process.env.XDD_DATA_DIR = TMP;

const store = await import("../lib/store.mjs");
const { routes, ROUTE_PATHS } = await import("../lib/web-api.mjs");
const { resolvePublicFile, WORKBENCH_PATH, WORKBENCH_API_PATH, WORKBENCH_MEDIA_PATH } = await import("../lib/workbench.mjs");

function fakeRes() {
  const state = { status: 0, headers: {}, body: "", headersSent: false };
  return {
    state,
    writeHead(status, headers) { state.status = status; state.headers = headers || {}; state.headersSent = true; },
    end(body) { state.body = body === undefined ? "" : String(body); }
  };
}

function call(routePath, req) {
  const route = routes().find(function (r) { return r.path === routePath; });
  assert.ok(route, "route exists: " + routePath);
  const res = fakeRes();
  return Promise.resolve(route.handler(Object.assign({ method: "GET" }, req || {}), res)).then(function () { return res; });
}

test("ROUTE_PATHS 含工作台三条前缀路由，且确实是 prefix", function () {
  [WORKBENCH_PATH, WORKBENCH_MEDIA_PATH, WORKBENCH_API_PATH].forEach(function (p) {
    assert.ok(ROUTE_PATHS.indexOf(p) !== -1, "ROUTE_PATHS 缺 " + p);
    const route = routes().find(function (r) { return r.path === p; });
    assert.equal(route.kind, "prefix", p + " 必须是 prefix");
  });
});

test("GET /post-draft/workbench/ → 200 text/html，且页面用相对路径加载 app.js / style.css", async function () {
  const res = await call(WORKBENCH_PATH, { url: WORKBENCH_PATH + "/" });
  assert.equal(res.state.status, 200);
  assert.equal(res.state.headers["content-type"], "text/html; charset=utf-8");
  assert.ok(res.state.body.indexOf('name="post-draft-workbench"') !== -1, "要有面板探测用的标记");
  assert.ok(res.state.body.indexOf('href="style.css"') !== -1, "style.css 必须是相对路径");
  assert.ok(res.state.body.indexOf('src="app.js"') !== -1, "app.js 必须是相对路径");
  assert.equal(res.state.body.indexOf('href="/style.css"'), -1, "绝对路径在宿主上会 404");
});

test("GET /post-draft/workbench/app.js 与 style.css 都能取到，Content-Type 正确", async function () {
  const js = await call(WORKBENCH_PATH, { url: WORKBENCH_PATH + "/app.js" });
  assert.equal(js.state.status, 200);
  assert.equal(js.state.headers["content-type"], "text/javascript; charset=utf-8");
  assert.ok(js.state.body.indexOf("postDraft.lang") !== -1);

  const css = await call(WORKBENCH_PATH, { url: WORKBENCH_PATH + "/style.css" });
  assert.equal(css.state.status, 200);
  assert.equal(css.state.headers["content-type"], "text/css; charset=utf-8");
  assert.ok(css.state.body.indexOf("body") !== -1);
});

test("缺尾斜杠时 302 到带斜杠的地址（否则相对路径会解析到上一层）", async function () {
  const res = await call(WORKBENCH_PATH, { url: WORKBENCH_PATH + "?lang=en" });
  assert.equal(res.state.status, 302);
  assert.equal(res.state.headers.location, WORKBENCH_PATH + "/?lang=en");
});

test("路径穿越被拒：../、编码 %2e%2e%2f、绝对路径都出不了 public/", async function () {
  assert.equal(resolvePublicFile("/../config.json"), null);
  assert.equal(resolvePublicFile("/../../lib/web-api.mjs"), null);
  assert.equal(resolvePublicFile("/%2e%2e%2fconfig.json"), null);
  assert.equal(resolvePublicFile("//etc/passwd"), null, "绝对路径不能被当成 public 下的文件");
  assert.ok(resolvePublicFile("/app.js"), "正常文件仍然可解析");

  // 接口前缀同样不假设宿主匹配：规范化后的路径出了前缀就 404
  const apiEscape = await call(WORKBENCH_API_PATH, { url: WORKBENCH_API_PATH + "/../state" });
  assert.equal(apiEscape.state.status, 404);

  for (const p of [WORKBENCH_PATH + "/../package.json", WORKBENCH_PATH + "/%2e%2e%2fpackage.json", WORKBENCH_PATH + "/../../lib/web-api.mjs"]) {
    const res = await call(WORKBENCH_PATH, { url: p });
    assert.equal(res.state.status, 404, p + " 必须 404");
    assert.equal(res.state.body.indexOf("dsh-post-draft-auto"), -1, "不能泄漏 package.json 内容");
  }
});

test("未知文件 404；非 GET/HEAD 405；HEAD 无 body", async function () {
  const missing = await call(WORKBENCH_PATH, { url: WORKBENCH_PATH + "/nope.js" });
  assert.equal(missing.state.status, 404);

  const posted = await call(WORKBENCH_PATH, { url: WORKBENCH_PATH + "/app.js", method: "POST" });
  assert.equal(posted.state.status, 405);
  assert.equal(posted.state.headers.allow, "GET, HEAD");

  const head = await call(WORKBENCH_PATH, { url: WORKBENCH_PATH + "/app.js", method: "HEAD" });
  assert.equal(head.state.status, 200);
  assert.equal(head.state.body, "");
});

test("卡片图：media/ 下的文件可取，越界路径 404", async function () {
  fs.mkdirSync(store.MEDIA_DIR, { recursive: true });
  fs.writeFileSync(path.join(store.MEDIA_DIR, "card-test.png"), Buffer.from("89504e470d0a1a0a", "hex"));
  const ok = await call(WORKBENCH_MEDIA_PATH, { url: WORKBENCH_MEDIA_PATH + "/card-test.png" });
  assert.equal(ok.state.status, 200);
  assert.equal(ok.state.headers["content-type"], "image/png");

  const escaped = await call(WORKBENCH_MEDIA_PATH, { url: WORKBENCH_MEDIA_PATH + "/%2e%2e%2fpackage.json" });
  assert.equal(escaped.state.status, 404);
  const unknown = await call(WORKBENCH_MEDIA_PATH, { url: WORKBENCH_MEDIA_PATH + "/nope.png" });
  assert.equal(unknown.state.status, 404);
});

test("工作台接口镜像：GET /post-draft/api/state 与 /drafts 走的是同一份实现", async function () {
  const state = await call(WORKBENCH_API_PATH, { url: WORKBENCH_API_PATH + "/state" });
  assert.equal(state.state.status, 200);
  assert.ok(state.state.headers["content-type"].indexOf("application/json") === 0);
  const summary = JSON.parse(state.state.body);
  assert.equal(typeof summary.total, "number");
  assert.ok(summary.counts && typeof summary.counts.drafted === "number");

  const drafts = await call(WORKBENCH_API_PATH, { url: WORKBENCH_API_PATH + "/drafts" });
  assert.equal(drafts.state.status, 200);
  assert.ok(Array.isArray(JSON.parse(drafts.state.body).drafts));
});

test("工作台接口镜像：POST /post-draft/api/weigh 与 4789 结果一致", async function () {
  const body = JSON.stringify({ text: "hello world" });
  const req = {
    method: "POST",
    url: WORKBENCH_API_PATH + "/weigh",
    on(evt, cb) { if (evt === "data") cb(Buffer.from(body)); if (evt === "end") cb(); }
  };
  const res = await call(WORKBENCH_API_PATH, req);
  assert.equal(res.state.status, 200);
  const payload = JSON.parse(res.state.body);
  assert.equal(payload.weight, 11);
  assert.equal(payload.limit, 280);
});

test("非 prefix 的旧路径不受影响：/post-draft/list 仍然返回 JSON", async function () {
  const res = await call("/post-draft/list", { url: "/post-draft/list" });
  assert.equal(res.state.status, 200);
  assert.ok(Array.isArray(JSON.parse(res.state.body).drafts));
});
