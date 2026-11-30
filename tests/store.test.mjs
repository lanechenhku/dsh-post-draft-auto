import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// 必须在 import store 之前设好，否则会写到真实 drafts/
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "xdd-store-"));
process.env.XDD_DATA_DIR = TMP;

const store = await import("../lib/store.mjs");
const compose = await import("../lib/compose.mjs");

const config = {
  limits: { tweet: 280 },
  brand: { name: "Acme", product: "DeepSeek Harness", color: "#0f766e", accent: "#14b8a6", footer: "example.com" },
  voice: { banned: [], maxHashtags: 3, maxEmoji: 5 },
  sources: {}
};

function ghCandidate(tag) {
  return compose.finalizeDraft(compose.composeGithubRelease({
    repo: "o/r",
    tag: tag,
    body: "- fix the broken hash routing\n- add dark theme toggle",
    publishedAt: "2026-01-02T00:00:00Z",
    url: "https://github.com/o/r/releases/tag/" + tag
  }, config), config);
}

test("同一个 source_key 只出一份草稿（幂等）", function () {
  const cand = ghCandidate("v1.2.3");
  const a = store.createDraft(cand, config, {});
  assert.equal(a.created, true);
  const b = store.createDraft(cand, config, {});
  assert.equal(b.created, false);
  assert.equal(b.draft.id, a.draft.id);
  assert.equal(store.listDrafts().length, 1);
});

test("published 后再次 createDraft 不会重复出稿", function () {
  const d = store.findBySourceKey("github:o/r@v1.2.3");
  assert.ok(d);
  const r = store.setStatus(d.id, "published");
  assert.equal(r.ok, true);
  const again = store.createDraft(ghCandidate("v1.2.3"), config, {});
  assert.equal(again.created, false);
  assert.equal(again.draft.status, "published");
});

test("published 写台账，且只写一次", function () {
  const posted = store.readPosted();
  assert.equal(posted.length, 1, "台账应只有 1 条");
  assert.equal(posted[0].sourceKey, "github:o/r@v1.2.3");
  assert.ok(posted[0].textHash);
  const d = store.findBySourceKey("github:o/r@v1.2.3");
  store.setStatus(d.id, "published");
  assert.equal(store.readPosted().length, 1, "重复置 published 不应再写台账");
});

test("状态机：published 是终态，不能再丢弃", function () {
  const d = store.findBySourceKey("github:o/r@v1.2.3");
  const r = store.setStatus(d.id, "discarded");
  assert.equal(r.ok, false);
  assert.equal(r.code, "bad_transition");
});

test("状态机：discarded 也是终态，且不再自动出稿", function () {
  const cand = ghCandidate("v2.0.0");
  const a = store.createDraft(cand, config, {});
  assert.equal(a.created, true);
  assert.equal(store.setStatus(a.draft.id, "discarded").ok, true);
  const again = store.createDraft(ghCandidate("v2.0.0"), config, {});
  assert.equal(again.created, false);
});

test("编辑后重算计权（不超 280）", function () {
  const cand = ghCandidate("v3.0.0");
  const a = store.createDraft(cand, config, {});
  const d = store.getDraft(a.draft.id);
  assert.ok(d.enWeight <= 280);
  assert.ok(d.zhWeight <= 280);
});
test("guard 变化会刷新草稿并把历史记下来", function () {
  const cand = ghCandidate("v4.0.0");
  cand.guard = { kind: "pending-rollout", online: "v3.9.0", local: "v4.0.0", message: "x" };
  const a = store.createDraft(cand, config, {});
  assert.equal(a.draft.guard.kind, "pending-rollout");
  const d = store.getDraft(a.draft.id);
  const cleared = Object.assign({}, cand, { guard: null });
  store.applyRegen(d, cleared, false);
  const after = store.getDraft(a.draft.id);
  assert.equal(after.guard, null);
  assert.ok(after.history.some(function (h) { return h.event === "guard-changed"; }));
});

// ---------- 旧文新发：复制一份回待发区（原条目/台账都不动） ----------

test("旧文新发：已发条目复制成新草稿，原条目与台账一个字都不变", function () {
  const a = store.createDraft(ghCandidate("v5.0.0"), config, {});
  assert.equal(store.setStatus(a.draft.id, "published", { note: "posted" }).ok, true);
  const postedBefore = store.readPosted().length;
  const ledgerBefore = fs.readFileSync(store.POSTED_FILE, "utf8");
  const originalBefore = store.getDraft(a.draft.id);

  const revived = store.reviveDraft(a.draft.id, config);
  assert.equal(revived.ok, true);
  assert.equal(revived.from, a.draft.id);

  const d = revived.draft;
  assert.notEqual(d.id, a.draft.id, "必须是新 id");
  assert.equal(d.status, "drafted", "新副本回到待发");
  assert.equal(new Date(d.createdAt).toISOString(), d.createdAt, "createdAt 是现在的时间戳");
  assert.equal(d.enText, originalBefore.enText, "EN 正文照搬");
  assert.equal(d.zhText, originalBefore.zhText, "ZH 正文照搬");
  assert.equal(d.enWeight, originalBefore.enWeight);
  assert.equal(d.zhWeight, originalBefore.zhWeight);
  assert.equal(d.limit, originalBefore.limit);
  assert.deepEqual(d.source, originalBefore.source);
  assert.deepEqual(d.card, originalBefore.card);
  assert.equal(d.sourceKey, "github:o/r@v5.0.0#revived-1", "sourceKey 加 #revived-n，绕开同源去重");
  assert.equal(d.revivedFrom, a.draft.id);
  assert.ok(d.history.some(function (h) {
    return h.event === "revived" && h.note.indexOf("revived from " + a.draft.id) !== -1;
  }), "history 要记 revived from 原 id");

  assert.deepEqual(store.getDraft(a.draft.id), originalBefore, "原已发条目不能被改（状态/正文/history 都不能动）");
  assert.equal(store.readPosted().length, postedBefore, "台账条数不能变 —— 这条发过一次是事实");
  assert.equal(fs.readFileSync(store.POSTED_FILE, "utf8"), ledgerBefore, "台账文件必须逐字节不变");
});

test("旧文新发：同一篇反复启用不会撞 sourceKey，也不会被 createDraft 的去重挡住", function () {
  const a = store.createDraft(ghCandidate("v6.0.0"), config, {});
  assert.equal(store.setStatus(a.draft.id, "published").ok, true);

  const first = store.reviveDraft(a.draft.id, config);
  assert.equal(first.ok, true);
  assert.equal(first.draft.sourceKey, "github:o/r@v6.0.0#revived-1");

  // 副本发掉后再启用副本：key 继续往后排，而不是 #revived-1#revived-1
  assert.equal(store.setStatus(first.draft.id, "published").ok, true);
  const second = store.reviveDraft(first.draft.id, config);
  assert.equal(second.ok, true);
  assert.equal(second.draft.sourceKey, "github:o/r@v6.0.0#revived-2");
  assert.notEqual(second.draft.id, first.draft.id);

  // 再启用原条目：仍然是 #revived-3，每次都是新草稿
  const third = store.reviveDraft(a.draft.id, config);
  assert.equal(third.ok, true);
  assert.equal(third.draft.sourceKey, "github:o/r@v6.0.0#revived-3");

  const all = store.listDrafts();
  assert.equal(store.getDraft(a.draft.id).status, "published", "原条目还在已发");
  assert.equal(all.filter(function (d) { return d.revivedFrom === a.draft.id; }).length, 2);
  assert.equal(all.filter(function (d) { return d.revivedFrom === first.draft.id; }).length, 1);
});

test("旧文新发：丢弃条目也能启用；pending 照搬，guard 清掉但原因记进 history", function () {
  const cand = ghCandidate("v7.0.0");
  cand.pending = ["要点：补一句"];
  cand.guard = { kind: "pending-rollout", online: "v6.9.0", local: "v7.0.0", message: "部署没上线" };
  const a = store.createDraft(cand, config, {});
  assert.equal(store.setStatus(a.draft.id, "discarded").ok, true);

  const r = store.reviveDraft(a.draft.id, config);
  assert.equal(r.ok, true);
  assert.equal(r.draft.status, "drafted");
  assert.deepEqual(r.draft.pending, ["要点：补一句"], "正文原样复制，待补项仍然成立 → 保留");
  assert.equal(r.draft.guard, null, "guard 是来源当时的发布闸门，不该挡住新副本");
  assert.ok(r.draft.history.some(function (h) { return h.note.indexOf("guard dropped: pending-rollout") !== -1; }),
    "清掉 guard 但要把原因留在 history 里");
  assert.equal(store.getDraft(a.draft.id).status, "discarded", "原丢弃条目不变");
});

test("旧文新发：待发/已复制不能启用；不存在的 id 返回 not_found", function () {
  const a = store.createDraft(ghCandidate("v8.0.0"), config, {});
  const r = store.reviveDraft(a.draft.id, config);
  assert.equal(r.ok, false);
  assert.equal(r.code, "bad_status");
  assert.equal(r.from, "drafted");
  assert.equal(store.listDrafts().filter(function (d) { return d.revivedFrom === a.draft.id; }).length, 0);

  const missing = store.reviveDraft("d-nope", config);
  assert.equal(missing.ok, false);
  assert.equal(missing.code, "not_found");
});

