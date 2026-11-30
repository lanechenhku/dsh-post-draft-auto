import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "xdd-webapi-"));
process.env.XDD_DATA_DIR = TMP;

const store = await import("../lib/store.mjs");
const { routes } = await import("../lib/web-api.mjs");

const config = {
  limits: { tweet: 280 },
  brand: { name: "Acme", product: "DSH", color: "#0f766e", accent: "#14b8a6", footer: "x" },
  voice: { banned: [], maxHashtags: 3, maxEmoji: 5 },
  sources: {}
};

function makeDraft(overrides) {
  const candidate = Object.assign({
    sourceKey: "paper:test:web-api",
    source: { kind: "paper", label: "test", url: "https://example.org/p", version: "v1" },
    title: "A paper title",
    facts: [{ id: "f1", kind: "title", value: "", detail: "A paper title", sourceUrl: "https://example.org/p" }],
    enText: "A paper title is out.\n\nhttps://example.org/p",
    zhText: "A paper title 已发布。\n\nhttps://example.org/p",
    enWeight: 42,
    zhWeight: 48,
    pending: ["待补：中文一句话"],
    blockers: [],
    warnings: [],
    card: { title: "T", subtitle: "", version: "v1", bullets: [], brand: config.brand },
    generatedBy: "model",
    reference: null,
    guard: null
  }, overrides || {});
  return store.createDraft(candidate, config, { force: true });
}

function fakeRes() {
  const state = { status: 0, headers: {}, body: "" };
  return {
    state,
    writeHead(status, headers) { state.status = status; state.headers = headers || {}; },
    end(body) { state.body = body === undefined ? "" : String(body); }
  };
}

function findRoute(p) {
  const route = routes().find((r) => r.path === p);
  assert.ok(route, "route exists: " + p);
  return route;
}

test("GET /post-draft/list 返回轻量列表（不含正文；已发/丢弃也返回，由面板收进可展开的组）", async function () {
  const a = makeDraft();
  makeDraft({ sourceKey: "paper:test:web-api-2", title: "Discarded one", enText: "x", zhText: "y", status: undefined });
  const second = store.listDrafts().find((d) => d.title === "Discarded one");
  if (second) store.setStatus(second.id, "discarded");
  const res = fakeRes();
  await findRoute("/post-draft/list").handler({ method: "GET", url: "/post-draft/list" }, res);
  assert.equal(res.state.status, 200);
  const payload = JSON.parse(res.state.body);
  assert.equal(payload.ok, true);
  const row = payload.drafts.find((d) => d.id === a.draft.id);
  assert.ok(row, "新草稿在列表里");
  assert.equal(row.generatedBy, "model");
  assert.equal(row.enWeight, 42);
  assert.deepEqual(row.pending, ["待补：中文一句话"]);
  assert.equal(row.pendingCount, 1, "列表行带 pendingCount");
  assert.equal(row.blockerCount, 0);
  assert.deepEqual(row.blockers, []);
  assert.equal(row.enText, undefined, "列表不返回正文");
  assert.ok(!payload.drafts.some((d) => d.enText !== undefined), "任何列表行都不能带正文");
  const discarded = payload.drafts.find((d) => d.status === "discarded");
  assert.ok(discarded, "丢弃的也要返回：面板把它们收进「已发/丢弃」组，展开时才按需取正文");
});

test("GET /post-draft/copy 返回纯文本（无 markdown 符号）", async function () {
  const a = store.listDrafts().find((d) => d.sourceKey === "paper:test:web-api");
  const res = fakeRes();
  await findRoute("/post-draft/copy").handler({ method: "GET", url: "/post-draft/copy?id=" + a.id + "&part=en" }, res);
  assert.equal(res.state.status, 200);
  assert.equal(res.state.headers["content-type"], "text/plain; charset=utf-8");
  assert.ok(res.state.body.indexOf("A paper title is out.") !== -1);
  assert.equal(res.state.body.indexOf("**"), -1);
  assert.equal(res.state.body.indexOf("]("), -1);
});

test("GET /post-draft/copy 遇到 guard 返回 409，不返回正文", async function () {
  const g = makeDraft({
    sourceKey: "site:test:v1.2.4",
    title: "Acme v1.2.4",
    enText: "Acme v1.2.4 is out.",
    guard: { kind: "pending-rollout", online: "v1.2.3", local: "v1.2.4", message: "部署还没到线上" }
  });
  const res = fakeRes();
  await findRoute("/post-draft/copy").handler({ method: "GET", url: "/post-draft/copy?id=" + g.draft.id + "&part=en" }, res);
  assert.equal(res.state.status, 409);
  const payload = JSON.parse(res.state.body);
  assert.equal(payload.error, "guard");
  assert.equal(payload.guard.kind, "pending-rollout");
});

test("POST /post-draft/mark-posted 写台账；guard 的草稿被拒", async function () {
  const a = store.listDrafts().find((d) => d.sourceKey === "paper:test:web-api");
  const before = store.readPosted().length;
  const body = JSON.stringify({ id: a.id });
  const req = { method: "POST", url: "/post-draft/mark-posted", on(evt, cb) { if (evt === "data") cb(Buffer.from(body)); if (evt === "end") cb(); } };
  const res = fakeRes();
  await findRoute("/post-draft/mark-posted").handler(req, res);
  assert.equal(res.state.status, 200);
  assert.equal(JSON.parse(res.state.body).status, "published");
  assert.equal(store.readPosted().length, before + 1);

  const g = store.listDrafts().find((d) => d.sourceKey === "site:test:v1.2.4");
  const greq = { method: "POST", url: "/post-draft/mark-posted", on(evt, cb) { if (evt === "data") cb(Buffer.from(JSON.stringify({ id: g.id }))); if (evt === "end") cb(); } };
  const gres = fakeRes();
  await findRoute("/post-draft/mark-posted").handler(greq, gres);
  assert.equal(gres.state.status, 409);
  assert.equal(JSON.parse(gres.state.body).error, "guard");
});

test("copy 缺 id 返回 404", async function () {
  const res = fakeRes();
  await findRoute("/post-draft/copy").handler({ method: "GET", url: "/post-draft/copy?id=nope&part=en" }, res);
  assert.equal(res.state.status, 404);
});

// ---------- 已发/丢弃条目的展开详情：只读、按需取正文 ----------

test("GET /post-draft/text 一次返回完整 EN/ZH + 来源等元信息", async function () {
  const created = makeDraft({ sourceKey: "site:test:text-basic", title: "Text endpoint draft" });
  const id = created.draft.id;
  const res = fakeRes();
  await findRoute("/post-draft/text").handler({ method: "GET", url: "/post-draft/text?id=" + id }, res);
  assert.equal(res.state.status, 200);
  const payload = JSON.parse(res.state.body);
  assert.equal(payload.ok, true);
  const d = payload.draft;
  assert.equal(d.id, id);
  assert.ok(d.enText.indexOf("A paper title is out.") !== -1, "EN 正文要完整返回");
  assert.ok(d.zhText.indexOf("A paper title 已发布。") !== -1, "ZH 正文要完整返回");
  assert.equal(d.enText, "A paper title is out.\n\nhttps://example.org/p", "换行原样返回，不能被压平");
  assert.equal(d.source.label, "test");
  assert.equal(d.source.version, "v1");
  assert.equal(d.generatedBy, "model");
  assert.equal(d.enWeight, 42);
  assert.equal(d.limit, 280);
  assert.deepEqual(d.pending, ["待补：中文一句话"]);
  assert.equal(d.guardDetail, null);
  assert.ok(d.createdAt && d.updatedAt);
});

test("GET /post-draft/text 对 guard 条目也返回 200（读取不是「拿去发」，不沿用 copy 的 409）", async function () {
  const g = store.listDrafts().find((d) => d.sourceKey === "site:test:v1.2.4");
  assert.ok(g.guard, "这条必须是 guard 条目");
  const file = store.draftFile(g.id);
  const before = fs.readFileSync(file, "utf8");

  const copyRes = fakeRes();
  await findRoute("/post-draft/copy").handler({ method: "GET", url: "/post-draft/copy?id=" + g.id + "&part=en" }, copyRes);
  assert.equal(copyRes.state.status, 409, "copy 仍然按 guard 拒绝");

  const res = fakeRes();
  await findRoute("/post-draft/text").handler({ method: "GET", url: "/post-draft/text?id=" + g.id }, res);
  assert.equal(res.state.status, 200, "展开来看正文不能被 409 挡住");
  const d = JSON.parse(res.state.body).draft;
  assert.equal(d.guard, "pending-rollout");
  assert.equal(d.guardDetail.kind, "pending-rollout");
  assert.equal(d.guardDetail.online, "v1.2.3");
  assert.equal(d.guardDetail.local, "v1.2.4");
  assert.ok(d.enText.indexOf("Acme v1.2.4 is out.") !== -1);
  assert.equal(fs.readFileSync(file, "utf8"), before, "读正文必须只读：草稿文件一个字都不能变");
});

test("GET /post-draft/text 只读：已发条目的状态/台账不因读取而改动", async function () {
  const a = store.listDrafts().find((d) => d.sourceKey === "paper:test:web-api");
  assert.equal(a.status, "published", "前置：这条已经标记为已发");
  const postedBefore = store.readPosted().length;
  const before = store.getDraft(a.id);
  const res = fakeRes();
  await findRoute("/post-draft/text").handler({ method: "GET", url: "/post-draft/text?id=" + a.id + "&part=en" }, res);
  assert.equal(res.state.status, 200);
  const after = store.getDraft(a.id);
  assert.deepEqual(after, before, "读取不能把已发改回 copied/drafted，也不能写 history");
  assert.equal(store.readPosted().length, postedBefore, "读取不能写台账");
});

test("GET /post-draft/text 已发条目带 publishedAt 与 history 里的备注", async function () {
  const created = makeDraft({ sourceKey: "site:test:text-published", title: "Posted with a note" });
  const id = created.draft.id;
  const set = store.setStatus(id, "published", { note: "posted from the panel" });
  assert.equal(set.ok, true);

  const res = fakeRes();
  await findRoute("/post-draft/text").handler({ method: "GET", url: "/post-draft/text?id=" + id }, res);
  const d = JSON.parse(res.state.body).draft;
  assert.equal(d.status, "published");
  assert.ok(d.publishedAt, "published 必须带发布时刻，面板要显示「发布于」");
  assert.equal(d.publishedNote, "posted from the panel");
});

test("GET /post-draft/text 缺 id 400、找不到 404", async function () {
  const missing = fakeRes();
  await findRoute("/post-draft/text").handler({ method: "GET", url: "/post-draft/text" }, missing);
  assert.equal(missing.state.status, 400);

  const notFound = fakeRes();
  await findRoute("/post-draft/text").handler({ method: "GET", url: "/post-draft/text?id=nope" }, notFound);
  assert.equal(notFound.state.status, 404);
  assert.equal(JSON.parse(notFound.state.body).error, "draft-not-found");
});



test("GET /post-draft/copy 只读：已发条目的状态与台账不因复制而改动", async function () {
  const a = store.listDrafts().find(function (d) { return d.sourceKey === "paper:test:web-api"; });
  assert.equal(a.status, "published");
  const file = store.draftFile(a.id);
  const before = fs.readFileSync(file, "utf8");
  const ledgerBefore = fs.readFileSync(store.POSTED_FILE, "utf8");
  const res = fakeRes();
  await findRoute("/post-draft/copy").handler({ method: "GET", url: "/post-draft/copy?id=" + a.id + "&part=en" }, res);
  assert.equal(res.state.status, 200);
  assert.equal(store.getDraft(a.id).status, "published", "复制不能把已发改回 copied/drafted");
  assert.equal(fs.readFileSync(file, "utf8"), before);
  assert.equal(fs.readFileSync(store.POSTED_FILE, "utf8"), ledgerBefore, "复制不能动台账");
});

// ---------- 重新启用：POST /post-draft/revive（复制一份回待发区） ----------

function reviveReq(payload, method) {
  const body = typeof payload === "string" ? payload : JSON.stringify(payload);
  return {
    method: method || "POST",
    url: "/post-draft/revive",
    on(evt, cb) { if (evt === "data") cb(Buffer.from(body)); if (evt === "end") cb(); }
  };
}

test("POST /post-draft/revive：已发条目复制成新草稿，原条目与台账一个字都不变", async function () {
  const created = makeDraft({ sourceKey: "site:test:revive-1", title: "Revive me" });
  const id = created.draft.id;
  assert.equal(store.setStatus(id, "published", { note: "already out" }).ok, true);
  const before = store.getDraft(id);
  const postedBefore = store.readPosted().length;

  const res = fakeRes();
  await findRoute("/post-draft/revive").handler(reviveReq({ id: id }), res);
  assert.equal(res.state.status, 200);
  const payload = JSON.parse(res.state.body);
  assert.equal(payload.ok, true);
  assert.equal(payload.from, id);
  const d = payload.draft;
  assert.notEqual(d.id, id, "必须是新草稿，不是原地改状态");
  assert.equal(d.status, "drafted");
  assert.equal(d.enText, before.enText);
  assert.equal(d.zhText, before.zhText);
  assert.equal(store.getDraft(d.id).revivedFrom, id, "新草稿要指回原 id");
  assert.ok(d.history.some(function (h) { return h.event === "revived"; }));

  assert.equal(store.getDraft(id).status, "published", "原条目不能被改回 drafted/copied");
  assert.deepEqual(store.getDraft(id), before, "原已发条目一个字都不能变");
  assert.equal(store.readPosted().length, postedBefore, "台账不能因为启用而变动");

  const list = fakeRes();
  await findRoute("/post-draft/list").handler({ method: "GET", url: "/post-draft/list" }, list);
  const row = JSON.parse(list.state.body).drafts.find(function (x) { return x.id === d.id; });
  assert.ok(row, "新草稿要出现在列表里");
  assert.equal(row.status, "drafted");
  assert.equal(row.enText, undefined, "列表仍然不带正文");
});

test("POST /post-draft/revive：同一篇连续启用两次都成功（sourceKey 去重不会误拦）", async function () {
  const created = makeDraft({ sourceKey: "site:test:revive-twice", title: "Twice" });
  const id = created.draft.id;
  assert.equal(store.setStatus(id, "published").ok, true);

  const one = fakeRes();
  await findRoute("/post-draft/revive").handler(reviveReq({ id: id }), one);
  const two = fakeRes();
  await findRoute("/post-draft/revive").handler(reviveReq({ id: id }), two);
  assert.equal(one.state.status, 200);
  assert.equal(two.state.status, 200);
  const a = JSON.parse(one.state.body).draft;
  const b = JSON.parse(two.state.body).draft;
  assert.notEqual(a.id, b.id);
  assert.notEqual(store.getDraft(a.id).sourceKey, store.getDraft(b.id).sourceKey, "两条副本不能撞 sourceKey");
  assert.equal(store.listDrafts().filter(function (x) { return x.revivedFrom === id; }).length, 2);
  assert.equal(store.getDraft(id).status, "published");
});

test("POST /post-draft/revive：待发条目 409、缺 id 400、不存在 404、GET 405", async function () {
  const drafted = makeDraft({ sourceKey: "site:test:revive-drafted", title: "Still waiting" });
  let res = fakeRes();
  await findRoute("/post-draft/revive").handler(reviveReq({ id: drafted.draft.id }), res);
  assert.equal(res.state.status, 409);
  assert.equal(JSON.parse(res.state.body).error, "bad-status");

  res = fakeRes();
  await findRoute("/post-draft/revive").handler(reviveReq({}), res);
  assert.equal(res.state.status, 400);

  res = fakeRes();
  await findRoute("/post-draft/revive").handler(reviveReq({ id: "nope" }), res);
  assert.equal(res.state.status, 404);
  assert.equal(JSON.parse(res.state.body).error, "draft-not-found");

  res = fakeRes();
  await findRoute("/post-draft/revive").handler({ method: "GET", url: "/post-draft/revive?id=x" }, res);
  assert.equal(res.state.status, 405);
});

