# Changelog

所有值得记录的变更都写在这里。版本号遵循 semver；本包在 0.x 阶段不承诺 API 稳定。

## 0.4.2 — 2026-12-01

### 变更
- **已发 / 丢弃条目可以点开看了**：折叠组里每一整行是一个 `<button>`，点一下就地把内容展开，再点收起。
  展开后能读到完整 EN 正文与中文回复（保留换行、可选中复制）、来源、发布时间、备注，以及当时被 guard 拦下的原因。
  正文走新增的只读端点 `GET /post-draft/text` 按需读取，列表接口仍然不带正文，几十条已发也不会把 payload 撑大。
  展开状态由组件记在 `useState` 里，刷新数据不弹回；可同时展开多条（方便对比两条稿子）；Tab 可达、Enter/Space 触发。
- **重新启用（旧文新发）**：`POST /post-draft/revive` 把一条已发/丢弃的稿子**复制**成新草稿放回待发区——新 id、
  `sourceKey` 加 `#revived-n` 绕开原始来源的去重、status `drafted`、history 记 `revived from <原 id>`。
  原条目留在已发当历史，`posted.jsonl` 台账逐字节不变（「这条发过一次」是事实）。复制出来的新卡沿用现有的编辑 / 重新生成 / 语气 / 复制，
  所以「原样再发一次」和「换个说法再发一次」都不用另做入口。待补照搬；guard 不搬（它是来源当时的发布闸）但写进 history。
- **已发行显示发布时间**：列表接口补出 `publishedAt`，默认一行显示 `11-30 17:59`（英文 `Nov 30, 17:59`），
  展开区显示含年份与时区的完整时间。老数据缺失时回退到 history 里最后一次 `-> published`，再没有则显示 `—`。
- 「丢弃」条目不再被列表接口过滤，和已发共用同一个折叠组与同一套展开行为。

### 文档
- README（中英）、`docs/侧栏面板.md` 补上展开、重新启用与时间戳的说明。
- 新增 `docs/panel-archived-open.png`（展开的已发条目：时间戳 + 正文 + 重新启用按钮）；
  `docs/panel.png`、`docs/panel-expanded.png` 因 harness 修了 mini-react 的 `useState` 惰性初始值而重刷。

### 测试
- 146 → 170 通过。新增覆盖：展开/收起与键盘可达、列表不带正文而展开按需取、重新启用不改原条目与台账、
  同一 sourceKey 连续重新启用不被去重拦住、发布时间格式与时区、以及缺失 `publishedAt` 的回退顺序。

## 0.4.1 — 2026-12-01

### 变更
- **产品名统一为「X 出稿」/「Outbox for X」**：侧栏页签、面板大标题、网页工作台的 `<title>` 与页头都叫这个名字。
  包名 `dsh-post-draft-auto`、路由 `/post-draft/*`、tab id `post-draft`、草稿字段这类标识符一律不动（改了破兼容）。
  文案仍只在 `lib/i18n.mjs` 一处维护，`lib/client.js` / `public/app.js` 的内联副本同步。
- **面板视觉重排**（只动结构 + `S` 样式表，功能一个没少，仍是只读视图 + 跳工作台编辑）：
  - 草稿卡分三层：标题 + 右上角状态胶囊；第二行 `AI 生成 / 模板生成` 与 `EN n/280 ZH n/280` 压成一条基线；
    动作行单独一层。改成这个方向是因为原来的问题是「一坨方块」——所有东西同一层、没有主次。
  - 「待补」从几行大黄块降级成一行琥珀色告警（`⚠ 待补 2 处 · 前两条… 展开 ▸`）。
  - **告警行可展开**（修上一版把信息藏进悬停的缺陷）：整行是一个 `<button>`，点一下就地把完整条目展开成列表
    （每条一行、不截断），再点收起；guard 与待补共用同一个组件，只换 variant。展开状态用组件内部
    `useState` 记住，面板刷新数据/重渲染都不会弹回折叠；Tab 可达、Enter/Space 触发。`title` 悬停保留，但不再是唯一途径。
  - guard 用同形状的红色告警行，替代原来的整块红框。
  - 按钮分组：主操作「复制 EN」实心、次级「复制 ZH」，分隔线之后是弱化的「编辑 / 重新生成 / 语气」，「已发」靠右。
  - 空态换成虚线框里的「标题 + 提示」两行；已发/丢弃区用 chevron + 计数标题，每条单行（超长标题省略号）。
- harness 的 mini-react 补上「数字样式值自动补 px」（与 React 行为一致）；不补的话截图里的间距字号和真实面板对不上。

### 文档
- README（中英）、`docs/侧栏面板.md`、`skills/post-draft/SKILL.md`、插件系统提示里的产品名、`bin/serve.mjs` 启动行改成新名字。
- `docs/panel.png`、`docs/workbench.png` 重新生成；新增 `docs/panel-before.png`（改前对照）与
  `docs/panel-expanded.png`（待补/guard 展开态）。

### 测试
- 143 → 146 通过。新增「产品名：面板/工作台的标题统一为 X 出稿 / Outbox for X」一条；`apply` 注册页签的断言改成新名字；
  新增「待补：一行折叠、是能点开的按钮，展开列出全部条目、再点收起」与「guard：与待补同一套可展开告警行」两条。

## 0.4.0 — 2026-11-30

### 变更
- **npm 页面描述换掉旧口径**：不再以「bioRxiv DOI / Acme version」开头，改成通用的事实源
  （软件新版本 / npm 包 / 博客 / paper DOI / 任意链接），并点明工作台从面板直接打开、不用额外端口。

### 新增
- **网页工作台挂进 DSH 宿主（同源）**：插件现在把 `public/index.html` 挂到宿主自己的 webServer 上，
  稳定路径 `/post-draft/workbench/`——不占第二个进程、不用 `npm start`、不用记端口，和 GUI 同源。
  `app.js` / `style.css` 用页面里的相对路径加载（4789 那条路也照旧成立）。
- **侧栏面板顶部加「工作台」按钮**：新标签页打开上面那个同源页面；面板挂载时探一次该路由，旧宿主没有它时
  按钮直接不显示（不会点了白 404）。
- **工作台的数据接口也同源挂上**：`/post-draft/api/*`（复用 `lib/server.mjs` 导出的 `handleApi`，与 4789 的
  `/api/*` 同一份实现）与 `/post-draft/media/*`（卡片图）。前端按 `location.pathname` 自动选 `/api` 还是
  `/post-draft/api`，所以打开就能用，不是空壳。
- 静态读取防路径穿越：只读 `public/`，规范化 + realpath 双重校验，`../` 与 `%2e%2e%2f` 一律 404；
  只接受 GET / HEAD；缺尾斜杠时 302 到 `/post-draft/workbench/`（否则相对资源会解析到上一层）。

### 文档
- README（中英）：工作台的两种开法（面板按钮 / `npm start` 4789）、「只绑 127.0.0.1、没有鉴权」一段改成
  「4789 与宿主同源两条入口都没有登录校验」。
- `docs/侧栏面板.md`：补面板按钮、「工作台同源挂载」三条 prefix 路由与探测/降级说明。

### 测试
- 131 → 143 通过。新增 `tests/workbench.test.mjs`（10 条：首页 200 + `text/html`、`app.js`/`style.css` 可取、
  缺尾斜杠 302、`../` 与编码穿越 404、未知文件 404、非 GET 405、HEAD 无 body、卡片图可取、`/post-draft/api/*`
  镜像与 4789 结果一致、`ROUTE_PATHS` 含新路由）；`tests/client-module.test.mjs` 加 2 条探测/降级用例；
  `tests/plugin.test.mjs` 的路由断言改成 exact / prefix 分开比对。

## 0.3.8 — 2026-11-18

### 修正
- **触发语示例改对了**：0.3.7 里写的「你给我做的 X」把主语弄错、也把 X 当成了被做出来的东西。正确说法是——**X 是平台（推特），你说的是「我做了 YYY，想发条推特」**，YYY 可以是论文 / npm 包 / 版本 / 任何链接。README（中英）、面板空态提示、工作台文案表、`skills/post-draft/SKILL.md` 已统一。

## 0.3.7 — 2026-11-18

### 变更
- **触发语示例不再只写「我发了 X」**：用户经常是让 agent 替自己做完一件事再发推，所以示例改成两种入口都覆盖——「我发了 XXX」与「你给我做的 XXX 上线了，我要发个推」。
  涉及 README（中英）、面板空态提示（中英）、网页工作台内联词表、`skills/post-draft/SKILL.md` 的触发描述。只是文案，无逻辑改动。

## 0.3.6 — 2026-11-18

### 新增
- **「重新生成」改成一键投递**：点一下就把重写指令经 `sessionController.prompt` 送进当前会话（不需要再复制粘贴），消息带 `[出稿面板] 重写 <draftId>` 前缀，不会伪装成用户手打；投递失败自动退回复制，并说明原因。
- **设置面板（⚙，在刷新旁边）**：默认语气、界面语言、重写指令是否附带 facts / 语气约束、恢复默认；全部存 localStorage。
- **网页工作台也有中英切换**：与侧栏面板共用同一张词表（140 键）和同一个 localStorage 语言键，切一次两边都变。

### 修复
- **编辑保存报 `Unexpected end of JSON input`**：根因是运行中的 DSH 进程还没注册新路由（`GET /draft` 404、`POST /draft` 405，body 全空），客户端又直接 `response.json()`。现在：保存改走 POST（服务端 PUT/POST 都收）；`ROUTE_PATHS` 由 `routes()` 派生，不会再漏登记；客户端先看 `response.ok` 与 `content-type`，空 body/非 JSON 时显示「保存失败（HTTP 4xx）：…」；旧宿主时面板顶部直接提示「宿主还是旧版本，请重启 DSH」。

### 测试
- 126/126 通过。

## 0.3.5 — 2026-11-18

### 新增
- **侧栏面板加「重新生成」**：一键把重写指令复制到剪贴板（含这条稿的 facts、现有正文、选定的语气），粘进对话由模型重写后覆盖原稿。面板是纯客户端，调不到模型，所以不做「假装能重跑」。
- **侧栏面板加「直接编辑」**：EN / ZH 两个输入框原地改，实时显示计权字数；超 280 禁用保存。保存会落盘、重算权重、在 history 记一条 `manual edit`，并把该稿标为「已改」，与 AI 原稿区分。
- **四档语气**（中性 / 更口语 / 更技术 / 更短）进入重写指令；定义来自 `lib/rewrite.mjs`，不另造词库。
- **界面语言切换（中文 / English）**：面板全部文案走 `lib/i18n.mjs` 单一词表（49 个键），选择存 localStorage；有测试防止 client 内联副本与词表漂移。

### 测试
- 98/98 通过，新增编辑保存/超限拒绝/语气进入指令/i18n 表完整性等用例。

## 0.3.4 — 2026-11-18

### 新增
- `bin` 入口：`post-draft-auto`（网页工作台）、`post-draft-tool`（四个工具的 CLI）、`post-draft`（出稿 CLI），装成全局包后可直接运行。

### 变更
- **准备 npm 首发**：去掉 `private: true`；补 `repository`（改为真实仓库地址）、`homepage`（npm 包页）、`bugs`、`author`、`engines.dsh`。
- `files` 改为**白名单**：只打包 `bin/` `lib/` `public/` `skills/` `data/fixtures/mock.json` `cordis.patch.yml` `config.json` `config.local.example.json` `voice.md` `README.md` `LICENSE` `CHANGELOG.md`。
  本机的 `config.local.json`、`state/`、`drafts/`、`media/`、`.env*`、`*.log`、`docs/`、`tests/` 一律不进包。
- 新增 `prepublishOnly: npm test`：`npm publish` 前必须跑完整测试。

### 文档
- README（中英）：安装一节补 npm 装法（`npm i -g dsh-post-draft-auto` / `npx`）与三个 bin 名。

### 测试
- 80/80 通过（发布门禁即此命令）。

## 0.3.3 — 2026-11-18

### 新增
- **侧栏面板把「已发 / 丢弃」收进折叠组**：顶部只留待发与已复制，归档的稿子合并为一行「▸ 已发 3 · 丢弃 1」，默认收起，点开才展开；展开状态记在 `localStorage`，刷新和重开都保持。
- 点「已发」后卡片**即时**从顶部挪进折叠组（乐观更新，失败回滚），不用再手点「刷新」。
- 归档组里的卡片用紧凑样式：只留标题、来源标签和计权字数，不再重复给复制按钮。

### 测试
- 新增 6 项分组用例（无归档不出现该组、已发 3 + 丢弃 1 的文案、只有一种状态不出现 0、默认收起、状态读写）；80/80 通过。

## 0.3.2 — 2026-11-18

### 修复
- **草稿列表的“AI 生成 / 模板生成”徽标恒显示为「模板生成」**：`/api/drafts` 与面板用的 `/post-draft/list` 各自手抄了一份字段清单，都漏了 `generatedBy`，前端读不到就按 `template` 兜底。
  现在两个接口共用 `lib/store.mjs` 的 `draftRow` / `listRows` 作为列表字段的**唯一来源**，以后加字段不会再出现「一个接口有、另一个接口没有」。

### 测试
- 新增真实 HTTP 用例：`generatedBy: "model"` 的草稿经 `/api/drafts` 返回后仍为 `model`；74/74 通过。

## 0.3.1 — 2026-11-18

### 新增
- **`config.local.json` 覆盖层（不入库）**：在 `config.json` 之上做深合并，用来把本机或内部的真实端点、版本文件路径填进去，而不必污染公开仓库。合并规则：对象 → 深合并；对象数组 → 按 index 逐个合并；原始值数组 → 整体替换；需要整体替换某个对象时用 `$replace` 兜底。
- `config.local.example.json`：只有键名与注释，不含任何真实地址。

### 修复
- 版本类事实的 `label` / `sourceKey` 不再硬编码产品名，改从 `config.brand.name` 与 `config.site.id` 读取，因此仓库里可以只留中性默认值。

### 测试
- 新增 7 项覆盖层合并测试；73/73 通过。

## 0.3.0 — 2026-11-18

### 新增
- **侧栏「出稿」面板**（DSH 客户端插件）：在 DSH 右侧栏注册一个页签，列出草稿，每行「复制 EN / 复制 ZH / 已发」，不用再打开本地网页工作台。
  - 宿主半部分通过 `ctx.webServer.register` 暴露三个同源接口：`GET /post-draft/list`、`GET /post-draft/copy`、`POST /post-draft/mark-posted`。
  - 浏览器半部分（`lib/client.js`）不依赖构建工具，由 DSH 的模块加载器直接加载；React 由宿主注入。
  - 复制三级降级：`navigator.clipboard` → 临时 `textarea` + `execCommand("copy")` → 保留选中并提示按 ⌘C。
- `package.json` 增加 `dsh.client` 与 `exports["./client"]`；`lib/plugin.mjs` 的 `inject` 增加 `webServer`。

### 文档
- `docs/侧栏面板.md`：面板的接线方式、验证步骤；`docs/panel-harness.*` 用于在不重启 DSH 的情况下渲染同一份面板代码并验证复制链路。

## 0.2.0 — 2026-11-17

### 新增
- **AI 写稿链路**：四个模型可调用工具 `post_facts` / `post_save` / `post_list` / `post_mark_posted`，插件与 CLI 共用 `lib/tools.mjs` 一份实现。
  - `post_facts` 抓带 `sourceUrl` 的真实事实：bioRxiv/medRxiv DOI、产品版本（线上端点 + 本地版本文件双源）、npm 包、任意 URL、一句话。
  - `post_save` 由模型自己写 EN 主推 + ZH 回复 + 卡片文案；模板只作 fallback，草稿上用 `generatedBy: "model" | "template"` 标出来。
  - 计权长度在落盘时就校验（CJK 按 2 计），超标直接拦。
- 事实与正文的一致性校验：正文里出现的版本号/日期/百分数/作者名必须能在 facts 里找到，找不到就标「待补」并写进 `pending`。
- 双源一致性守卫：线上版本端点与本地版本文件不一致时，复制与「已发」都会被拒绝（本地新 → `pending-rollout`；线上新 → 提醒核对）。
- 发布说明事实链路：功能点只从配置的 `releaseNotesFiles` 里取；没有该版条目就退到参考文件原文；两处都没有则留「待补」，不编。

## 0.1.0 — 2026-11-16

### 新增
- 本地出稿工作台（零依赖 HTTP 服务 + 单页 UI）：草稿列表、EN/ZH 计权、卡片图、事实表、复制、标记已发、本地台账。
- 采集器：npm / GitHub Releases / bioRxiv（json-api）/ RSS / arXiv / 站点版本，都能用配置开关启停。
- 卡片图渲染：本地 Chrome 无头截图，缺 Chrome 时退回 SVG。
- X（Twitter）计权长度实现：CJK 与 emoji 按 2 计，URL 统一按 23 计。

### 说明
- 不调用任何 X 写接口，不需要 cookie、token 或 API key；发布由人手动复制粘贴完成。
