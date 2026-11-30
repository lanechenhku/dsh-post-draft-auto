#!/usr/bin/env node
// 生成 docs/panel-harness.html：把一份合成草稿数据 + 真实 lib/client.js 装进一个可渲染的最小宿主页。
// 用途：DSH 侧栏要重启才出现，构建期先用 harness 渲染同一份面板代码，验证 UI 与复制降级；数据是合成的，
// 不读本地草稿库，所以任何机器上都能跑出同样的结果。
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");

const data = {
  ok: true,
  total: 5,
  drafts: [
    {
      id: "d-fixture-1",
      title: "Example preprint: a neutral demo title",
      status: "drafted",
      generatedBy: "model",
      sourceKey: "paper:demo:example-1",
      enWeight: 194,
      zhWeight: 131,
      limit: 280,
      pending: [],
      blockers: [],
      guard: null,
      createdAt: "2026-11-18T00:00:00.000Z"
    },
    {
      id: "d-fixture-2",
      title: "example-package",
      status: "drafted",
      generatedBy: "template",
      sourceKey: "npm:example-package@1.2.3",
      enWeight: 84,
      zhWeight: 79,
      limit: 280,
      pending: ["要点：一句话说清这次最重要的变化", "链接：仓库 / 发布页"],
      blockers: [],
      guard: null,
      createdAt: "2026-11-18T00:00:00.000Z"
    },
    {
      id: "d-fixture-3",
      title: "Example product v1.3.0",
      status: "drafted",
      generatedBy: "template",
      sourceKey: "site:example-product:v1.3.0",
      enWeight: 83,
      zhWeight: 78,
      limit: 280,
      pending: [],
      blockers: [],
      guard: "pending-rollout",
      createdAt: "2026-11-18T00:00:00.000Z"
    },
    {
      // 已发的一条：折叠组里点开就能读回完整 EN/ZH（docs/panel-archived-open.png）
      id: "d-fixture-4",
      title: "Earlier demo post, already published",
      status: "published",
      generatedBy: "model",
      sourceKey: "site:example-earlier:v1.0.0",
      source: { kind: "site", label: "Example product", url: "https://example.org/earlier", version: "v1.0.0" },
      enWeight: 120,
      zhWeight: 96,
      limit: 280,
      pending: [],
      blockers: [],
      guard: null,
      createdAt: "2026-11-10T00:00:00.000Z",
      updatedAt: "2026-11-10T09:30:00.000Z"
    },
    {
      // 丢弃的一条：host 的 /post-draft/list 现在也会返回 discarded，面板把它收进同一组
      id: "d-fixture-5",
      title: "Discarded demo post",
      status: "discarded",
      generatedBy: "template",
      sourceKey: "site:example-discarded:v0.9.0",
      source: { kind: "site", label: "Example product", url: "https://example.org/discarded", version: "v0.9.0" },
      enWeight: 74,
      zhWeight: 70,
      limit: 280,
      pending: [],
      blockers: [],
      guard: null,
      createdAt: "2026-11-05T00:00:00.000Z",
      updatedAt: "2026-11-06T08:15:00.000Z"
    }
  ]
};

const copyTexts = {
  "d-fixture-1": {
    en: "New preprint: Example preprint, a neutral demo of the draft desk.\n\n· first bullet from the abstract\n· second bullet, with its source\n\nhttps://example.org/paper",
    zh: "新 preprint：Example preprint —— X 出稿的中性示例稿。\n\n· 摘要里的第一条要点\n· 第二条要点，同样来自摘要\n\nhttps://example.org/paper"
  },
  "d-fixture-2": {
    en: "example-package 1.2.3 is out.\n\nhttps://example.org/package",
    zh: "example-package 1.2.3 已发布。\n\nhttps://example.org/package"
  },
  "d-fixture-3": {
    en: "Example product v1.3.0 is out.\n\nhttps://example.org/product",
    zh: "Example product v1.3.0 已发布。"
  }
};

// 已发/丢弃条目展开时才取：/post-draft/text?id=... 的返回（含正文与关键元信息）
const texts = {
  "d-fixture-4": {
    status: "published",
    enText: "Earlier demo post: Example product v1.0.0 is out.\n\n· first shipped feature\n· second shipped feature\n\nhttps://example.org/earlier",
    zhText: "早先的一条：Example product v1.0.0 已发布。\n\n· 第一个上线的功能\n· 第二个上线的功能\n\nhttps://example.org/earlier",
    publishedAt: "2026-11-10T09:30:00.000Z",
    publishedNote: "posted by hand from the panel",
    guardDetail: null
  },
  "d-fixture-5": {
    status: "discarded",
    enText: "Draft that was never posted: Example product v0.9.0.\n\nhttps://example.org/discarded",
    zhText: "没发出去的一条：Example product v0.9.0。\n\nhttps://example.org/discarded",
    publishedAt: null,
    publishedNote: "",
    guardDetail: null
  }
};

const template = fs.readFileSync(path.join(here, "panel-harness.template.html"), "utf8");
const mini = fs.readFileSync(path.join(here, "mini-react.js"), "utf8");
const client = fs.readFileSync(path.join(root, "lib/client.js"), "utf8");

const html = template
  .replace("/*__DATA__*/ null", JSON.stringify(data))
  .replace("/*__COPY__*/ null", JSON.stringify(copyTexts))
  .replace("/*__TEXTS__*/ null", JSON.stringify(texts))
  .replace("/*__MINIREACT__*/", mini)
  .replace("/*__CLIENT__*/", client);

fs.writeFileSync(path.join(here, "panel-harness.html"), html);
console.log("harness written: docs/panel-harness.html | drafts=" + data.drafts.length + " | bytes=" + html.length);
