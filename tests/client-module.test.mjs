import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { fileURLToPath } from "node:url";

const CLIENT = fileURLToPath(new URL("../lib/client.js", import.meta.url));

/** 在假 window 里加载浏览器半部分，返回插件对象。 */
function loadClient() {
  const source = fs.readFileSync(CLIENT, "utf8");
  let definition = null;
  globalThis.window = {
    __ModuleLoader__: {
      load(def) { definition = def; }
    }
  };
  try {
    // eslint-disable-next-line no-eval
    (0, eval)(source);
  } finally {
    delete globalThis.window;
  }
  assert.ok(definition, "客户端模块必须调用 __ModuleLoader__.load");
  assert.equal(definition.id, "dsh-post-draft-auto");
  const react = {
    createElement(type, props) {
      return { type, props: props || {}, children: Array.prototype.slice.call(arguments, 2) };
    },
    useState(initial) { return [initial, function () {}]; },
    useEffect() {},
    useCallback(fn) { return fn; }
  };
  return definition.factory(function (name) {
    if (name === "react") return react;
    throw new Error("unexpected require: " + name);
  });
}

test("客户端模块导出 cordis 契约与侧栏注册", function () {
  const mod = loadClient();
  assert.equal(mod.name, "dsh-post-draft-auto");
  assert.deepEqual(mod.inject, ["slots", "sidebarRightTabs"]);
  assert.equal(typeof mod.apply, "function");
});

test("产品名：面板/工作台的标题统一为 X 出稿 / Outbox for X", function () {
  const { STRINGS } = loadClient().__internals;
  assert.equal(STRINGS.zh["app.title"], "X 出稿");
  assert.equal(STRINGS.zh["wb.title"], "X 出稿");
  assert.equal(STRINGS.zh["wb.docTitle"], "X 出稿");
  assert.equal(STRINGS.en["app.title"], "Outbox for X");
  assert.equal(STRINGS.en["wb.title"], "Outbox for X");
  assert.equal(STRINGS.en["wb.docTitle"], "Outbox for X");
});

test("apply 注册「X 出稿」页签 + 两个 slot", function () {
  const mod = loadClient();
  const tabs = [];
  const slots = [];
  const ctx = {
    effect(fn) { return fn(); },
    get(name) {
      if (name === "slots") return {
        inject(slotName, fn) { slots.push(slotName); fn(); },
        register(spec, component) { return { spec, component }; }
      };
      if (name === "sidebarRightTabs") return {
        register(spec) { tabs.push(spec); return function () {}; }
      };
      return undefined;
    }
  };
  mod.apply(ctx);
  assert.equal(tabs.length, 1);
  assert.equal(tabs[0].kind, "post-draft");
  assert.equal(tabs[0].id, "post-draft");
  assert.equal(typeof tabs[0].title, "function");
  assert.equal(tabs[0].title(), "X 出稿");
  assert.deepEqual(slots, ["sidebar.right.pane.tab", "sidebar.right.pane.tab.title"]);
});

test("复制：优先 navigator.clipboard", async function () {
  const mod = loadClient();
  const written = [];
  const result = await mod.__internals.copyText("hello", {
    navigator: { clipboard: { writeText: async (t) => { written.push(t); } } },
    document: {}
  });
  assert.deepEqual(result, { ok: true, method: "clipboard" });
  assert.deepEqual(written, ["hello"]);
});

test("复制：clipboard 被拒时退到 textarea + execCommand", async function () {
  const mod = loadClient();
  const area = { value: "", style: {}, setAttribute() {}, focus() {}, select() {} };
  const doc = {
    createElement() { return area; },
    body: { appendChild(node) { doc.appended = node; }, removeChild() { doc.removed = true; } },
    execCommand(cmd) { return cmd === "copy"; }
  };
  const result = await mod.__internals.copyText("正文", {
    navigator: { clipboard: { writeText: async () => { throw new Error("NotAllowedError"); } } },
    document: doc
  });
  assert.deepEqual(result, { ok: true, method: "execCommand" });
  assert.equal(area.value, "正文");
  assert.equal(doc.removed, true, "复制成功后移除临时 textarea");
});

test("复制：两者都失败时保留选中并返回提示", async function () {
  const mod = loadClient();
  const area = { value: "", style: {}, setAttribute() {}, focus() {}, select() {} };
  const doc = {
    createElement() { return area; },
    body: { appendChild() {}, removeChild() {} },
    execCommand() { return false; }
  };
  const result = await mod.__internals.copyText("x", {
    navigator: { clipboard: { writeText: async () => { throw new Error("denied"); } } },
    document: doc
  });
  assert.equal(result.ok, false);
  assert.equal(result.method, "selected");
  assert.equal(result.selection, area, "留着选中让用户按 ⌘C");
});

test("复制：没有 document 也没有 clipboard 时明确失败", async function () {
  const mod = loadClient();
  const result = await mod.__internals.copyText("x", { navigator: {}, document: undefined });
  assert.equal(result.ok, false);
  assert.equal(result.method, "none");
});
// ---------- 折叠组：分组 / 文案 / 记忆 / 乐观更新 ----------

function fakeStorage(initial) {
  const map = Object.assign({}, initial || {});
  return {
    getItem: function (k) { return Object.prototype.hasOwnProperty.call(map, k) ? map[k] : null; },
    setItem: function (k, v) { map[k] = String(v); },
    removeItem: function (k) { delete map[k]; },
    dump: function () { return map; }
  };
}

test("分组：没有已发/丢弃时不出现折叠组，文案为空", function () {
  const mod = loadClient();
  const drafts = [{ id: "a", status: "drafted" }, { id: "b", status: "copied" }];
  const g = mod.__internals.splitDrafts(drafts);
  assert.equal(g.active.length, 2);
  assert.equal(g.archived.length, 0);
  assert.equal(mod.__internals.archivedLabel(g.archived, "zh"), "", "没有归档时 label 必须为空，面板据此不渲染该组");
});

test("分组：已发 3 + 丢弃 1 → 文案「已发 3 · 丢弃 1」，顶部只剩待发/已复制", function () {
  const mod = loadClient();
  const drafts = [
    { id: "a", status: "drafted" },
    { id: "b", status: "published" },
    { id: "c", status: "published" },
    { id: "d", status: "discarded" },
    { id: "e", status: "published" },
    { id: "f", status: "copied" }
  ];
  const g = mod.__internals.splitDrafts(drafts);
  assert.deepEqual(g.active.map(function (d) { return d.id; }), ["a", "f"]);
  assert.deepEqual(g.archived.map(function (d) { return d.id; }), ["b", "c", "d", "e"]);
  assert.equal(mod.__internals.archivedLabel(g.archived, "zh"), "已发 3 · 丢弃 1");
});

test("分组：只有一种状态时文案不出现 0", function () {
  const mod = loadClient();
  assert.equal(mod.__internals.archivedLabel([{ status: "published" }, { status: "published" }], "zh"), "已发 2");
  assert.equal(mod.__internals.archivedLabel([{ status: "discarded" }], "zh"), "丢弃 1");
  assert.equal(mod.__internals.archivedLabel([], "zh"), "");
});

test("折叠状态：默认收起，写过的值会被读回", function () {
  const mod = loadClient();
  const empty = fakeStorage({});
  assert.equal(mod.__internals.readArchivedOpen({ storage: empty }), false, "默认必须收起");
  assert.equal(mod.__internals.ARCHIVED_KEY, "postDraft.publishedOpen");

  mod.__internals.writeArchivedOpen(true, { storage: empty });
  assert.equal(empty.dump()[mod.__internals.ARCHIVED_KEY], "1");
  assert.equal(mod.__internals.readArchivedOpen({ storage: empty }), true);

  mod.__internals.writeArchivedOpen(false, { storage: empty });
  assert.equal(mod.__internals.readArchivedOpen({ storage: empty }), false);
});

test("折叠状态：localStorage 不可用时不抛错、按收起处理", function () {
  const mod = loadClient();
  const broken = { getItem: function () { throw new Error("denied"); }, setItem: function () { throw new Error("denied"); } };
  assert.equal(mod.__internals.readArchivedOpen({ storage: broken }), false);
  assert.doesNotThrow(function () { mod.__internals.writeArchivedOpen(true, { storage: broken }); });
  assert.equal(mod.__internals.readArchivedOpen({ storage: null }), false);
});

test("乐观更新：markPublished 把目标改成 published，不改原数组、不动其它条目顺序", function () {
  const mod = loadClient();
  const before = [{ id: "a", status: "drafted" }, { id: "b", status: "drafted" }];
  const after = mod.__internals.markPublished(before, "b");
  assert.equal(after[1].status, "published");
  assert.equal(after[0].status, "drafted");
  assert.equal(before[1].status, "drafted", "不能改到原数组，失败回滚要靠它");
  assert.deepEqual(after.map(function (d) { return d.id; }), ["a", "b"]);

  const g = mod.__internals.splitDrafts(after);
  assert.deepEqual(g.active.map(function (d) { return d.id; }), ["a"], "点完已发，卡片立刻离开顶部");
  assert.deepEqual(g.archived.map(function (d) { return d.id; }), ["b"]);
  assert.equal(mod.__internals.archivedLabel(g.archived, "zh"), "已发 1");
});
// ---------- 界面语言 ----------

test("语言：默认中文，写过的 en 会被读回", function () {
  const mod = loadClient();
  const empty = fakeStorage({});
  assert.equal(mod.__internals.readLang({ storage: empty }), "zh", "默认必须是中文");
  assert.equal(mod.__internals.LANG_KEY, "postDraft.lang");
  mod.__internals.writeLang("en", { storage: empty });
  assert.equal(empty.dump()[mod.__internals.LANG_KEY], "en");
  assert.equal(mod.__internals.readLang({ storage: empty }), "en");
});

test("语言：localStorage 不可用时按中文处理，不抛错", function () {
  const mod = loadClient();
  const broken = { getItem: function () { throw new Error("denied"); }, setItem: function () { throw new Error("denied"); } };
  assert.equal(mod.__internals.readLang({ storage: broken }), "zh");
  assert.doesNotThrow(function () { mod.__internals.writeLang("en", { storage: broken }); });
});

test("语言：折叠组文案跟着语言走", function () {
  const mod = loadClient();
  const archived = [{ status: "published" }, { status: "published" }, { status: "discarded" }];
  assert.equal(mod.__internals.archivedLabel(archived, "zh"), "已发 2 · 丢弃 1");
  assert.equal(mod.__internals.archivedLabel(archived, "en"), "Posted 2 · Discarded 1");
});
// ---------- 保存失败的可读错误（用户报的 P0） ----------

function fakeResponse(spec) {
  return {
    ok: spec.ok,
    status: spec.status,
    headers: { get: function () { return spec.contentType || ""; } },
    text: function () { return Promise.resolve(spec.body === undefined ? "" : spec.body); }
  };
}

test("readJsonResponse：500 + 空 body 不抛 JSON 解析错误，给出 HTTP 状态码", async function () {
  const mod = loadClient();
  await assert.rejects(
    function () { return mod.__internals.readJsonResponse(fakeResponse({ ok: false, status: 500, body: "" }), "保存失败"); },
    function (err) {
      assert.ok(err.message.indexOf("保存失败") !== -1, err.message);
      assert.ok(err.message.indexOf("HTTP 500") !== -1, err.message);
      assert.ok(err.message.indexOf("empty body") !== -1, err.message);
      assert.equal(err.message.indexOf("Unexpected end of JSON input"), -1, "不能再把 JSON 解析错误抛给用户");
      return true;
    }
  );
});

test("readJsonResponse：HTTP 200 + 非 JSON 原文，错误里带原文前 200 字", async function () {
  const mod = loadClient();
  await assert.rejects(
    function () { return mod.__internals.readJsonResponse(fakeResponse({ ok: true, status: 200, body: "Internal Server Error: boom", contentType: "text/plain" }), "保存失败："); },
    function (err) {
      assert.ok(err.message.indexOf("HTTP 200") !== -1, err.message);
      assert.ok(err.message.indexOf("Internal Server Error") !== -1, err.message);
      assert.equal(err.message.indexOf("保存失败："), -1, "标签尾部的冒号要清掉，避免出现「保存失败：（HTTP…」");
      return true;
    }
  );
});

test("readJsonResponse：200 + 合法 JSON 正常返回；ok:false 也当错误", async function () {
  const mod = loadClient();
  const ok = await mod.__internals.readJsonResponse(fakeResponse({ ok: true, status: 200, body: JSON.stringify({ ok: true, value: 1 }), contentType: "application/json" }), "x");
  assert.equal(ok.value, 1);
  await assert.rejects(function () {
    return mod.__internals.readJsonResponse(fakeResponse({ ok: true, status: 200, body: JSON.stringify({ ok: false, error: "too_long" }), contentType: "application/json" }), "保存失败");
  }, /too_long/);
});

// ---------- 设置：默认值 / 持久化 / 恢复默认 ----------

test("设置：默认值（neutral + 两个开关都开）", function () {
  const mod = loadClient();
  const s = mod.__internals.readSettings({ storage: fakeStorage({}) });
  assert.deepEqual(s, { defaultTone: "neutral", includeFacts: true, includeVoice: true, sendMode: "send", deliveryMode: "queue" });
  assert.equal(mod.__internals.SETTINGS_KEY, "postDraft.settings");
});

test("设置：写入后能读回，未知语气回落 neutral", function () {
  const mod = loadClient();
  const st = fakeStorage({});
  mod.__internals.writeSettings({ defaultTone: "shorter", includeFacts: false, includeVoice: true }, { storage: st });
  const back = mod.__internals.readSettings({ storage: st });
  assert.deepEqual(back, { defaultTone: "shorter", includeFacts: false, includeVoice: true, sendMode: "send", deliveryMode: "queue" });

  st.setItem(mod.__internals.SETTINGS_KEY, JSON.stringify({ defaultTone: "" }));
  assert.equal(mod.__internals.readSettings({ storage: st }).defaultTone, "neutral");
});

test("设置：损坏的 JSON / storage 抛错时回落默认，不炸面板", function () {
  const mod = loadClient();
  const bad = fakeStorage({});
  bad.setItem(mod.__internals.SETTINGS_KEY, "{not json");
  assert.deepEqual(mod.__internals.readSettings({ storage: bad }), { defaultTone: "neutral", includeFacts: true, includeVoice: true, sendMode: "send", deliveryMode: "queue" });

  const broken = { getItem: function () { throw new Error("denied"); }, setItem: function () { throw new Error("denied"); } };
  assert.equal(mod.__internals.readSettings({ storage: broken }).defaultTone, "neutral");
  assert.doesNotThrow(function () { mod.__internals.writeSettings({ defaultTone: "technical" }, { storage: broken }); });
});

test("设置：恢复默认会写回 DEFAULT_SETTINGS", function () {
  const mod = loadClient();
  const st = fakeStorage({});
  mod.__internals.writeSettings({ defaultTone: "casual", includeFacts: false, includeVoice: false }, { storage: st });
  const reset = mod.__internals.writeSettings(mod.__internals.DEFAULT_SETTINGS, { storage: st });
  assert.deepEqual(reset, { defaultTone: "neutral", includeFacts: true, includeVoice: true, sendMode: "send", deliveryMode: "queue" });
  assert.deepEqual(mod.__internals.readSettings({ storage: st }), reset);
});

// ---------- 一键投递 / 降级复制 ----------

function deliveryDeps(overrides) {
  const state = { copied: [], sends: [], targets: 0 };
  const deps = {
    state: state,
    getPrompt: async function () { return "PROMPT TEXT"; },
    copy: async function (text) { state.copied.push(text); return { ok: true, method: "clipboard" }; },
    getTarget: async function () { state.targets += 1; return { session: overrides && overrides.noSession ? null : { sessionId: "sess-1", short: "sess-1", cwd: "/w" } }; },
    confirmTarget: function () { return overrides && overrides.confirmTarget === false ? false : true; },
    send: async function (payload) {
      state.sends.push(payload);
      if (overrides && overrides.sendThrows) throw new Error("boom");
      if (overrides && overrides.rejected) return { ok: false, error: "rejected" };
      return { ok: true, sessionId: "sess-1", short: "sess-1", mode: payload.mode, requestId: payload.requestId };
    },
    newRequestId: function () { return "req-fixed"; }
  };
  return deps;
}

test("投递：默认一键投递，成功时不复制", async function () {
  const mod = loadClient();
  const deps = deliveryDeps();
  const result = await mod.__internals.deliverOrCopy("d1", { tone: "shorter", lang: "zh", sendMode: "send", deliveryMode: "queue" }, deps);
  assert.equal(result.delivered, true);
  assert.equal(result.copied, false);
  assert.equal(deps.state.copied.length, 0);
  assert.equal(deps.state.sends.length, 1);
  assert.equal(deps.state.sends[0].requestId, "req-fixed");
  assert.equal(deps.state.sends[0].mode, "queue");
  assert.equal(deps.state.sends[0].facts, true, "默认带 facts");
});

test("投递：被拒 / 抛错 / 没有会话都退回复制指令", async function () {
  const mod = loadClient();
  for (const scenario of [{ rejected: true }, { sendThrows: true }, { noSession: true }]) {
    const deps = deliveryDeps(scenario);
    const result = await mod.__internals.deliverOrCopy("d1", { tone: "neutral", lang: "zh", sendMode: "send" }, deps);
    assert.equal(result.delivered, false, JSON.stringify(scenario));
    assert.equal(result.copied, true, JSON.stringify(scenario));
    assert.deepEqual(deps.state.copied, ["PROMPT TEXT"]);
  }
});

test("投递：sendMode=copy 时完全不碰会话", async function () {
  const mod = loadClient();
  const deps = deliveryDeps();
  const result = await mod.__internals.deliverOrCopy("d1", { sendMode: "copy" }, deps);
  assert.equal(result.copied, true);
  assert.equal(deps.state.targets, 0);
  assert.equal(deps.state.sends.length, 0);
});

test("投递：用户取消投递不发送也不复制", async function () {
  const mod = loadClient();
  const deps = deliveryDeps({ confirmTarget: false });
  const result = await mod.__internals.deliverOrCopy("d1", { sendMode: "send" }, deps);
  assert.equal(result.delivered, false);
  assert.equal(result.reason, "cancelled");
  assert.equal(deps.state.sends.length, 0);
  assert.equal(deps.state.copied.length, 0);
});

test("设置：新增 sendMode / deliveryMode 默认值与持久化", function () {
  const mod = loadClient();
  const st = fakeStorage({});
  const defaults = mod.__internals.readSettings({ storage: st });
  assert.equal(defaults.sendMode, "send");
  assert.equal(defaults.deliveryMode, "queue");
  mod.__internals.writeSettings({ sendMode: "copy", deliveryMode: "steer" }, { storage: st });
  const back = mod.__internals.readSettings({ storage: st });
  assert.equal(back.sendMode, "copy");
  assert.equal(back.deliveryMode, "steer");
  assert.equal(mod.__internals.DEFAULT_SETTINGS.sendMode, "send");
});

// ---------- 网页工作台入口：探测 + 降级 ----------

test("工作台入口：宿主真挂了页面（带标记）才返回 true", async function () {
  const mod = loadClient();
  assert.equal(mod.__internals.WORKBENCH_URL, "/post-draft/workbench/");
  const yes = await mod.__internals.probeWorkbench(async function () {
    return { ok: true, text: async function () { return '<meta name="post-draft-workbench" content="1">'; } };
  });
  assert.equal(yes, true);
});

test("工作台入口：旧宿主 404 / 回落成 GUI 首页 / 网络错误 → false（按钮直接不显示）", async function () {
  const mod = loadClient();
  const missing = await mod.__internals.probeWorkbench(async function () {
    return { ok: false, status: 404, text: async function () { return ""; } };
  });
  assert.equal(missing, false, "旧宿主没有这条路由");

  // DSH 的 fallback 会给未匹配路径返回 200 + SPA 首页，所以不能只看状态码
  const fallback = await mod.__internals.probeWorkbench(async function () {
    return { ok: true, text: async function () { return "<!doctype html><title>DeepSeek Harness</title>"; } };
  });
  assert.equal(fallback, false, "回落到 GUI 首页时也不能显示按钮");

  const boom = await mod.__internals.probeWorkbench(async function () { throw new Error("network"); });
  assert.equal(boom, false);
});

// ---------- 待补 / guard 告警行：默认折叠、点一下就地展开 ----------

/** 带真实 state 的 React 替身：可以「点一下 → 重新渲染」，用来验证展开/收起。 */
function makeRenderer() {
  const hooks = [];
  let cursor = 0;
  const react = {
    createElement(type, props) {
      return { type, props: props || {}, children: Array.prototype.slice.call(arguments, 2) };
    },
    useState(initial) {
      const at = cursor++;
      if (!(at in hooks)) hooks[at] = initial;
      return [hooks[at], function (next) { hooks[at] = typeof next === "function" ? next(hooks[at]) : next; }];
    },
    useEffect() {},
    useCallback(fn) { return fn; }
  };
  const source = fs.readFileSync(CLIENT, "utf8");
  let definition = null;
  globalThis.window = { __ModuleLoader__: { load(def) { definition = def; } } };
  try {
    // eslint-disable-next-line no-eval
    (0, eval)(source);
  } finally {
    delete globalThis.window;
  }
  const mod = definition.factory(function (name) {
    if (name === "react") return react;
    throw new Error("unexpected require: " + name);
  });
  return { internals: mod.__internals, draw(fn) { cursor = 0; return fn(); } };
}

// 把函数组件就地展开成宿主节点（与 mini-react 的 renderNode 一致），只走一遍，
// 这样 hooks 的调用顺序和真实渲染一致，不会因为多次遍历把 state 弄乱。
function flattenTree(node, out) {
  const acc = out || [];
  if (!node) return acc;
  if (Array.isArray(node)) { node.forEach(function (n) { flattenTree(n, acc); }); return acc; }
  if (typeof node !== "object") return acc;
  if (typeof node.type === "function") {
    const rendered = node.type(Object.assign({}, node.props, { children: node.children }));
    flattenTree(rendered, acc);
    return acc;
  }
  acc.push(node);
  (node.children || []).forEach(function (c) { flattenTree(c, acc); });
  return acc;
}

function leafText(leaves) { return leaves.map(textOf).join(""); }

// 只展开数组、不展开函数组件：确认 DraftCard 里挂的确实是 NoteRow
function flattenRaw(node, out) {
  const acc = out || [];
  if (!node) return acc;
  if (Array.isArray(node)) { node.forEach(function (n) { flattenRaw(n, acc); }); return acc; }
  if (typeof node !== "object") return acc;
  acc.push(node);
  (node.children || []).forEach(function (c) { flattenRaw(c, acc); });
  return acc;
}

function textOf(node) {
  if (node === null || node === undefined) return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join("");
  return (node.children || []).map(textOf).join("");
}

function draftProps(draft) {
  return {
    draft: draft, lang: "zh", tones: [], tone: "", editing: false,
    onCopy() {}, onEdit() {}, onRegenerate() {}, onPosted() {}, onToneChange() {},
    onEditChange() {}, onSaveEdit() {}, onCancelEdit() {}
  };
}

function baseDraft(patch) {
  return Object.assign({
    id: "d-test", title: "Demo", status: "drafted", generatedBy: "template",
    enWeight: 10, zhWeight: 10, limit: 280, pending: [], guard: null
  }, patch || {});
}

function noteButton(tree, kind) {
  return flattenTree(tree).filter(function (n) {
    return n.type === "button" && n.props && n.props["data-note"] === kind;
  })[0];
}

test("待补：一行折叠、是能点开的按钮，展开列出全部条目、再点收起", function () {
  const r = makeRenderer();
  const draft = baseDraft({ pending: ["要点：一句话", "链接：仓库", "作者：示例"] });

  const noteProps = {
    lang: "zh", variant: "pending", icon: "⚠",
    title: "待补 3 处",
    collapsed: "待补 3 处 · 要点：一句话 · 链接：仓库 · +1",
    items: draft.pending
  };
  const closedLeaves = flattenTree(r.draw(function () { return r.internals.NoteRow(noteProps); }));
  const closedBtn = noteButton(closedLeaves, "pending");
  assert.ok(closedBtn, "待补行必须是 <button>（Tab + Enter/Space 可达）");
  assert.equal(closedBtn.props["aria-expanded"], "false");
  assert.equal(typeof closedBtn.props.onClick, "function");
  assert.ok(textOf(closedBtn).indexOf("待补 3 处") !== -1);
  assert.ok(textOf(closedBtn).indexOf("展开") !== -1, "折叠时要给出「展开」提示，不能只靠悬停");
  const titles = closedLeaves.filter(function (n) {
    return n.props && typeof n.props.title === "string" && n.props.title.indexOf("作者：示例") !== -1;
  });
  assert.equal(titles.length, 1, "完整条目仍保留在 title 里（悬停可看，但不是唯一途径）");
  assert.ok(leafText(closedLeaves).indexOf("作者：示例") === -1, "折叠时正文里不展开条目");

  closedBtn.props.onClick();
  const openLeaves = flattenTree(r.draw(function () { return r.internals.NoteRow(noteProps); }));
  const openBtn = noteButton(openLeaves, "pending");
  assert.equal(openBtn.props["aria-expanded"], "true");
  assert.ok(textOf(openBtn).indexOf("收起") !== -1);
  const openText = leafText(openLeaves);
  ["要点：一句话", "链接：仓库", "作者：示例"].forEach(function (item) {
    assert.ok(openText.indexOf(item) !== -1, "展开后要逐条显示: " + item);
  });

  openBtn.props.onClick();
  const againLeaves = flattenTree(r.draw(function () { return r.internals.NoteRow(noteProps); }));
  assert.equal(noteButton(againLeaves, "pending").props["aria-expanded"], "false", "再点一次要收起");
});

test("guard：与待补同一套可展开告警行，不是一个只读 div", function () {
  const r = makeRenderer();
  const draft = baseDraft({ guard: { code: "pending-rollout", message: "本地已 bump、线上还没上线" } });
  const cardTree = r.draw(function () { return r.internals.DraftCard(draftProps(draft)); });
  const wired = flattenRaw(cardTree).filter(function (n) { return n.type === r.internals.NoteRow; });
  assert.deepEqual(wired.map(function (n) { return n.props.variant; }), ["guard"], "guard 也要走 NoteRow，不能自己写个 div");

  const pendingCard = r.draw(function () { return r.internals.DraftCard(draftProps(baseDraft({ pending: ["要点：一句话"] }))); });
  const pendingWired = flattenRaw(pendingCard).filter(function (n) { return n.type === r.internals.NoteRow; });
  assert.deepEqual(pendingWired.map(function (n) { return n.props.variant; }), ["pending"]);

  const guardProps = {
    lang: "zh", variant: "guard", icon: "!",
    title: "先别发：本地已 bump、线上还没上线",
    collapsed: "先别发：本地已 bump、线上还没上线",
    items: []
  };
  const leaves = flattenTree(r.draw(function () { return r.internals.NoteRow(guardProps); }));
  const btn = noteButton(leaves, "guard");
  assert.ok(btn, "guard 行必须同样是 <button>");
  assert.equal(btn.props["aria-expanded"], "false");
  assert.ok(textOf(btn).indexOf("先别发") !== -1);
  assert.ok(textOf(btn).indexOf("展开") !== -1);
});

// ---------- 已发/丢弃条目：点开就能读到当时发出去的正文 ----------

function archivedDraft(patch) {
  return Object.assign({
    id: "d-pub",
    title: "Earlier demo post, already published",
    status: "published",
    generatedBy: "model",
    edited: false,
    source: { kind: "site", label: "Example product", url: "https://example.org/product", version: "v1.0.0" },
    enWeight: 120,
    zhWeight: 96,
    limit: 280,
    pending: [],
    guard: null,
    createdAt: "2026-11-10T00:00:00.000Z",
    updatedAt: "2026-11-10T09:30:00.000Z"
  }, patch || {});
}

function archivedDetail(patch) {
  return Object.assign({
    id: "d-pub",
    title: "Earlier demo post, already published",
    status: "published",
    source: { kind: "site", label: "Example product", url: "https://example.org/product", version: "v1.0.0" },
    generatedBy: "model",
    enWeight: 120,
    zhWeight: 96,
    limit: 280,
    enText: "First line of the post.\n\nSecond paragraph with https://example.org/product",
    zhText: "第一条正文。\n\n第二段，带换行。",
    updatedAt: "2026-11-10T09:30:00.000Z",
    publishedAt: "2026-11-10T09:30:00.000Z",
    publishedNote: "posted by hand",
    guardDetail: null
  }, patch || {});
}

function tick() { return new Promise(function (resolve) { setTimeout(resolve, 0); }); }

function archivedCardTree(r, props) {
  return flattenTree(r.draw(function () { return r.internals.ArchivedCard(props); }));
}

function archivedButton(leaves, id) {
  return leaves.filter(function (n) {
    return n.type === "button" && n.props && n.props["data-archived"] === (id || "d-pub");
  })[0];
}

function detailNode(leaves, id) {
  return leaves.filter(function (n) { return n.props && n.props["data-archived-detail"] === (id || "d-pub"); })[0];
}

test("已发条目：整行是可聚焦 button，默认一行摘要；点一下就地展开完整 EN/ZH，再点收起", async function () {
  const r = makeRenderer();
  const fetched = [];
  const props = {
    draft: archivedDraft(),
    lang: "zh",
    fetchText: function (id) { fetched.push(id); return Promise.resolve(archivedDetail()); }
  };

  const closed = archivedCardTree(r, props);
  const btn = archivedButton(closed);
  assert.ok(btn, "整行必须是 <button>（Tab 可达，Enter/Space 原生触发）");
  assert.equal(btn.props.type, "button");
  assert.equal(btn.props.disabled, undefined, "不能是 disabled，否则键盘也点不动");
  assert.equal(btn.props["aria-expanded"], "false");
  assert.ok(textOf(btn).indexOf("Earlier demo post") !== -1, "摘要行要有标题");
  assert.ok(textOf(btn).indexOf("展开") !== -1, "折叠时要有可见的「展开」提示，不能只靠悬停");
  assert.equal(detailNode(closed), undefined, "折叠时不渲染详情");
  assert.equal(fetched.length, 0, "没展开就不该请求正文（列表可能有几十条已发）");

  btn.props.onClick();
  await tick();
  const open = archivedCardTree(r, props);
  const openBtn = archivedButton(open);
  assert.equal(openBtn.props["aria-expanded"], "true");
  assert.ok(textOf(openBtn).indexOf("收起") !== -1);
  assert.deepEqual(fetched, ["d-pub"], "展开时按 id 懒加载一次正文");

  const en = open.filter(function (n) { return n.props && n.props["data-archived-body"] === "en"; })[0];
  const zh = open.filter(function (n) { return n.props && n.props["data-archived-body"] === "zh"; })[0];
  assert.ok(en && zh, "展开区要同时给 EN 和 ZH");
  assert.equal(textOf(en), archivedDetail().enText, "EN 完整正文（换行不能被吃掉）");
  assert.equal(textOf(zh), archivedDetail().zhText);
  assert.equal(en.props.style.whiteSpace, "pre-wrap");
  assert.equal(zh.props.style.userSelect, "text", "正文要能选中复制；复制不经过状态接口");

  const bodyText = leafText(open);
  ["已发", "发布于 2026-11-10 09:30", "备注：posted by hand", "Example product v1.0.0"].forEach(function (needle) {
    assert.ok(bodyText.indexOf(needle) !== -1, "展开区要有关键元信息: " + needle);
  });

  openBtn.props.onClick();
  const again = archivedCardTree(r, props);
  assert.equal(archivedButton(again).props["aria-expanded"], "false", "再点一次要收起");
  assert.equal(leafText(again).indexOf("Second paragraph"), -1);
});

test("已发条目：展开区唯一的动作是「重新启用」，没有复制/标记已发这类会改原条目状态的按钮", async function () {
  const r = makeRenderer();
  const props = { draft: archivedDraft(), lang: "zh", fetchText: function () { return Promise.resolve(archivedDetail()); } };
  archivedButton(archivedCardTree(r, props)).props.onClick();
  await tick();
  const open = archivedCardTree(r, props);
  const detail = detailNode(open);
  assert.ok(detail, "详情区要挂在卡片里");
  const inner = flattenRaw(detail).filter(function (n) { return n.type === "button"; });
  assert.equal(inner.length, 1, "展开区只该有一个动作按钮（重新启用）");
  assert.equal(inner[0].props["data-archived-revive"], "d-pub");
  assert.equal(inner[0].props.type, "button", "原生 button，Tab + Enter/Space 可达");
  assert.equal(inner[0].props.title, "复制一份到待发区，可以改，也可以再发一次", "title 要写清后果");
});

test("已发条目：点「重新启用」只调一次宿主动作，进行中禁用（防连点复制出两份）", async function () {
  const r = makeRenderer();
  const calls = [];
  let release = null;
  const props = {
    draft: archivedDraft(),
    lang: "zh",
    fetchText: function () { return Promise.resolve(archivedDetail()); },
    onRevive: function (id) {
      calls.push(id);
      return new Promise(function (resolve) { release = resolve; });
    }
  };
  archivedButton(archivedCardTree(r, props)).props.onClick();
  await tick();

  const findRevive = function () {
    return archivedCardTree(r, props).filter(function (n) {
      return n.type === "button" && n.props && n.props["data-archived-revive"] === "d-pub";
    })[0];
  };
  const idle = findRevive();
  assert.ok(idle, "展开区要有「重新启用」按钮");
  assert.ok(textOf(idle).indexOf("重新启用") !== -1);

  idle.props.onClick();
  await tick();
  assert.deepEqual(calls, ["d-pub"], "只调一次，不自己复制正文");
  const busy = findRevive();
  assert.equal(busy.props.disabled, true, "请求没回来之前要禁用，避免连点出两份");
  assert.ok(textOf(busy).indexOf("复制中") !== -1);
  busy.props.onClick();
  await tick();
  assert.deepEqual(calls, ["d-pub"], "禁用期间再点不能再发请求");

  release({ ok: true, draft: { id: "d-new" } });
  await tick();
  await tick();
  const back = findRevive();
  assert.equal(back.props.disabled, false, "成功后按钮恢复可用");
  assert.ok(textOf(back).indexOf("重新启用") !== -1);
});

test("已发条目：重新启用失败时按钮恢复可用，不把展开区卡死", async function () {
  const r = makeRenderer();
  let attempts = 0;
  const props = {
    draft: archivedDraft(),
    lang: "zh",
    fetchText: function () { return Promise.resolve(archivedDetail()); },
    onRevive: function () {
      attempts += 1;
      return Promise.reject(new Error("HTTP 500"));
    }
  };
  archivedButton(archivedCardTree(r, props)).props.onClick();
  await tick();
  const findRevive = function () {
    return archivedCardTree(r, props).filter(function (n) {
      return n.type === "button" && n.props && n.props["data-archived-revive"] === "d-pub";
    })[0];
  };
  findRevive().props.onClick();
  await tick();
  await tick();
  const back = findRevive();
  assert.equal(attempts, 1);
  assert.equal(back.props.disabled, false, "失败也要恢复，不能永远禁用");
  assert.ok(textOf(back).indexOf("重新启用") !== -1);
});

test("已发条目：取正文失败要看得见，并能重试", async function () {
  const r = makeRenderer();
  let attempts = 0;
  const props = {
    draft: archivedDraft(),
    lang: "zh",
    fetchText: function () {
      attempts += 1;
      if (attempts === 1) return Promise.reject(new Error("HTTP 500：boom"));
      return Promise.resolve(archivedDetail());
    }
  };
  archivedButton(archivedCardTree(r, props)).props.onClick();
  await tick();
  const failed = archivedCardTree(r, props);
  const failedText = leafText(failed);
  assert.ok(failedText.indexOf("正文读取失败") !== -1, "失败必须写在面板里，不能只在 console");
  assert.ok(failedText.indexOf("HTTP 500") !== -1);
  const retry = failed.filter(function (n) {
    return n.type === "button" && n.props && n.props["data-archived-retry"] === "d-pub";
  })[0];
  assert.ok(retry, "失败要能给重试按钮");
  retry.props.onClick();
  await tick();
  const ok = archivedCardTree(r, props);
  assert.equal(archivedButton(ok).props["aria-expanded"], "true");
  assert.ok(leafText(ok).indexOf("First line of the post.") !== -1, "重试成功后正文要出现");
});

test("已发条目：guard 条目展开后能看懂当时为什么被拦", async function () {
  const r = makeRenderer();
  const guard = { kind: "pending-rollout", online: "v1.2.3", local: "v1.2.4", message: "部署还没到线上" };
  const props = {
    draft: archivedDraft({ guard: "pending-rollout" }),
    lang: "zh",
    fetchText: function () { return Promise.resolve(archivedDetail({ guardDetail: guard })); }
  };
  archivedButton(archivedCardTree(r, props)).props.onClick();
  await tick();
  const open = archivedCardTree(r, props);
  const line = open.filter(function (n) { return n.props && n.props["data-archived-guard"] === "1"; })[0];
  assert.ok(line, "guard 原因要单独一行显示在展开区");
  const text = textOf(line);
  assert.ok(text.indexOf("先别发") !== -1);
  assert.ok(text.indexOf("本地已 bump") !== -1);
  assert.ok(text.indexOf("线上 v1.2.3") !== -1 && text.indexOf("本地 v1.2.4") !== -1, "要给出线上/本地版本，才能判断是不是部署没到");

  const en = r.internals.guardReasonText("en", guard);
  assert.ok(en.indexOf("Hold on") !== -1, en);
  assert.ok(en.indexOf("online v1.2.3 / local v1.2.4") !== -1, en);
  assert.equal(r.internals.guardReasonText("zh", null), "");
});

test("已发条目：刷新数据（换一份新的列表行）后展开状态与正文都不弹回", async function () {
  const r = makeRenderer();
  const props = { draft: archivedDraft(), lang: "zh", fetchText: function () { return Promise.resolve(archivedDetail()); } };
  archivedButton(archivedCardTree(r, props)).props.onClick();
  await tick();
  assert.equal(archivedButton(archivedCardTree(r, props)).props["aria-expanded"], "true");

  // 模拟 /post-draft/list 刷新：同一 id 的新对象（updatedAt 变了），React 按 key 复用组件
  const refreshed = { draft: archivedDraft({ updatedAt: "2026-11-11T08:00:00.000Z" }), lang: "zh", fetchText: props.fetchText };
  const after = archivedCardTree(r, refreshed);
  assert.equal(archivedButton(after).props["aria-expanded"], "true", "刷新后不能弹回折叠");
  assert.ok(leafText(after).indexOf("First line of the post.") !== -1, "刷新后正文还在，不用重新点");
});

test("已发条目：两条可以同时展开，互不影响", async function () {
  const r = makeRenderer();
  const makeProps = function (id, en) {
    return {
      draft: archivedDraft({ id: id, title: "Post " + id }),
      lang: "zh",
      fetchText: function () { return Promise.resolve(archivedDetail({ id: id, enText: en })); }
    };
  };
  const p1 = makeProps("d-one", "ONE body");
  const p2 = makeProps("d-two", "TWO body");
  const draw = function () {
    return flattenTree(r.draw(function () {
      return [r.internals.ArchivedCard(p1), r.internals.ArchivedCard(p2)];
    }));
  };
  archivedButton(draw(), "d-one").props.onClick();
  await tick();
  archivedButton(draw(), "d-two").props.onClick();
  await tick();
  const both = draw();
  assert.equal(archivedButton(both, "d-one").props["aria-expanded"], "true");
  assert.equal(archivedButton(both, "d-two").props["aria-expanded"], "true");
  const text = leafText(both);
  assert.ok(text.indexOf("ONE body") !== -1 && text.indexOf("TWO body") !== -1);
  archivedButton(both, "d-one").props.onClick();
  const onlySecond = draw();
  assert.equal(archivedButton(onlySecond, "d-one").props["aria-expanded"], "false");
  assert.equal(archivedButton(onlySecond, "d-two").props["aria-expanded"], "true", "收起一条不能连带收起另一条");
});

test("取正文：只读 GET /post-draft/text，id 正确编码，结果解包 draft", async function () {
  const mod = loadClient();
  assert.equal(mod.__internals.draftTextPath("d-abc"), "/post-draft/text?id=d-abc");
  assert.equal(mod.__internals.draftTextPath("a b&c"), "/post-draft/text?id=a%20b%26c");
  const calls = [];
  const draft = await mod.__internals.fetchArchivedText("d-abc", {
    fetchJson: function (path, init, label) {
      calls.push({ path: path, init: init, label: label });
      return Promise.resolve({ ok: true, draft: { id: "d-abc", enText: "EN", zhText: "ZH" } });
    }
  });
  assert.deepEqual(calls, [{ path: "/post-draft/text?id=d-abc", init: { method: "GET" }, label: "" }]);
  assert.equal(draft.enText, "EN");
});


test("重新启用：POST /post-draft/revive 只传 id，并解包新草稿", async function () {
  const mod = loadClient();
  const calls = [];
  const draft = await mod.__internals.reviveArchived("d-pub", {
    fetchJson: function (path, init, label) {
      calls.push({ path: path, init: init, label: label });
      return Promise.resolve({ ok: true, from: "d-pub", draft: { id: "d-new", status: "drafted" } });
    }
  });
  assert.deepEqual(calls, [{
    path: "/post-draft/revive",
    init: { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: "d-pub" }) },
    label: ""
  }]);
  assert.equal(draft.id, "d-new");
  assert.equal(draft.status, "drafted");
});

