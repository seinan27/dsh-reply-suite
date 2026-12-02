# 回复质量观测审查 · 2026-12-02

范围是本插件的回合观测、风格证据和显示口径，不动模型参数、人格、已记录的会话、手动 `/loop-repair` 行为。不引入第二个模型或后台自检。机器报告只用元数据。

## 开工快照与验收

09:46，桌面状态 API 当时留存 32 轮：26 有最终正文，6 无最终正文（`completed` 1、`aborted` 5）；旧“空转信号”212 = 105 个无 text 的推理调用 + 0 个尾部复读命中 + 107 个定时器脉冲。这是三个不同的量，不是 212 轮故障，也不能反推其中多少次真空转。

| 优先级 | 旧版复现 / 风险 | 这次的验收标准 |
|---|---|---|
| P0 | 一次正常带工具的推理，0/30/60 秒分别有推理、工具参数、结束，被计为“仅推理”，最长无进展报 60 秒。交替催促后接正常结语，尾部判据漏报。 | 工具步不算仅推理；工具参数推进时间；只在同一个推理块内统计短句复读。中止/达到预算不等于正常空结束；流原样透传。 |
| P0 | 面板把步骤、脉冲相加；中止和完成空答挤在一个结果里；无正文和完整长回复的评分窗口混用。 | 交付结果按轮，信号按轮去重，显示各自分母。旧元数据无法重算的流信号只标旧口径。评分样本长度不覆盖真实正文长度。 |
| P1 | 已明确为聊天的空串、无列表的典型套话在旧函数中都得到 100。 | 空、未知体裁、文档均不出群聊参考分；显式聊天能区别无列表套话与普通短句。可解释的字面证据与作者身份分开；不保存匹配文本。 |

依据：安装版 DSH 0.2.2-rc.5 的 `session/event`、`llm/stream` 契约；旧版 `lib/checks/stall.js:105`、`:139`，`lib/store.js:99`、`client.js:75`、`lib/scores/humanity.js:122`（行号指还原点）。[OpenTelemetry 的分层观测例](https://opentelemetry.io/blog/2026/genai-observability/)只作为区分轮次、调用和工具的参考；未接入遥测服务。

还原点：`C:\DSH备份\reply-quality\quality-audit-20261202\source`（源码，不含 data）；同级 `profile\20261202-094633-before-quality-audit` 保存修改前桌面配置。工作副本 `F:\DSH\out\tmp\2026-12-02\quality-audit\reply-stage`。不提交 git，不覆盖既有数据。

## 已改与核验

| 契约 | 对应实现 / 测试 | 结果 |
|---|---|---|
| 主对话工具参数是进展，推理不等于空答 | `lib/checks/stall.js` / `bench/observation.test.mjs` | 工具样例：`reasoningOnly` 从 true 变 false，最长间隔从 60,000 变 30,000 ms。仅正常 `stop` 且确实只有推理才计入该调用指标。块内短句计数复用 `replayRepetition`，保留行尾连续 ≥15 行或周期 20–400 单元连续 ≥6 次的低置信度信号。 |
| 检测不干预，停顿按主请求归属 | `lib/index.js`、`observeLiveStream` | 跳过带 purpose 的辅助请求；工具单步的参数增量重置进展计时。测试逐块验证对象身份、回调抛错不影响流、上游错误原样传播、结束后停止计时。没有加入重试或自检。 |
| 展示真实交付和抽样范围 | `lib/checks/empty.js`、`lib/store.js`、`client.js` | 轮末才判“完成空答”，迟到事件不复活旧状态；超过 50,000 码点只跳过风格计算，51,015 码点夹具按实际长度入账。聚合中的同一轮可以有多个线索，但 `anyTurns` 只加一。 |
| 把字面模板和体裁校准分开 | `lib/scores/template.js`、`humanity.js`、`index.js` / `bench/style.test.mjs` | 同一组合成无列表套话：旧 100；新版显式聊天 25（形式参考 100，三个独立模板类目）。直接答句 100；单独“首先”不扣。空输入旧 100 → 新 null；运行时无体裁、技术文档均 null。25/100 不是质量百分比。 |
| 面板契约及刷新 | `client.js`、`package.json` / `bench/panel-contract.test.mjs` | 浏览器 factory 名从不带作用域改成 manifest 的 `@local/dsh-reply-quality`（宿主 `dsh-client-modules/src/index.ts:23` 以 manifest 名识别）。15 秒刷新从两个独立快照变一个，防并发/卸载后更新；模型表显示分母，加载、无数据、读取失败分别标记。 |

**真实故障回放（只读，不重写 JSONL）。** 每行比较同一批已结束调用，不能从这些数推断新模型会不会复读：

| 原轮次 | 模型调用数 | 误判风险高的旧“仅推理” → 新“只推理即正常停止” | 检出重复的调用数：旧 → 新 | 新短句重复次数 | 整轮结果 |
|---|---:|---:|---:|---:|---|
| 1397 | 2 | 1 → 0 | 0 → 2 | 50 | 完成、有正文 |
| 1398 | 1 | 1 → 0 | 0 → 0 | 0 | 中止、无正文 |
| 1399 | 5 | 3 → 0 | 0 → 4 | 94 | 完成、有正文 |

**语料。** 只复算指定的 154 条干净群聊，不纳入文档文字。152 条能计算单条平均句长，P25/P75 为 6/19，原值 5/17 是另一统计单位。142 条含可检查正文，四类模板命中 0 条；12 条不够评，不应算作通过。它是选过的单群参考，不是独立误报率，更不是模型聊天基线。

**复验入口（Windows；Node 24.21.0；DSH 0.2.2-rc.5）：**

```text
node --test bench/*.test.mjs
node bench/flash-factors.mjs --self-check
node bench/check-chat-reference.mjs F:/DSH/out/tmp/2026-12-01/corpus-lines.txt
```

- 改前新增 9 个针对性用例全红；最终 22/22 通过，原有历史筛选用例也在这 22 项内。另有 12 个采样对照臂离线自检。`before-tests.log`、`after-tests.log`、`chat-reference.json` 在本轮实验目录（工作副本的上一级）。
- 同目录 `verify.mjs <安装目录> repair-command|repair-cancel|repair-fail` 用独立 DSH_HOME 和回环 Messages 桩。真实 `max` 工具流程每组两轮、两次工具调用；正确识别第一轮两个重复调用、94 次短句重复、0 次工具误判。三组均得到最终正文，原历史仍可读。裸 Web 请求 401，带本次隔离凭证的页面、具名客户端资源和观测 API 为 200。无真实模型/账号请求。
- API/资源级验收不是视觉验收：没有控制用户当前窗口，也不宣称已逐像素检查深浅主题。UI 使用宿主主题 token，窄栏模型表可横向滚动。

**接口迁移。** 整轮字段可跨版本看；`schemaVersion=1` 的步骤指标无法重算，绝不补零或回填。`summaryVersion=2` 退役 `stallSignals`（保留键为 null），每模型旧步骤求和列改为 `item.signals` 下的有信号轮数与 `assessedTurns`。旧文件仅含元数据，不写入源码还原点。

## 后续建议（本轮未做）

1. **先保护日志写入。** 轮转目前直接覆盖原文件，读写异常会静默降级。改为同目录临时文件 + 原子替换，增加可见的读写失败计数，用磁盘满、占用和坏行夹具验收；不要在真实日志造故障。
2. **再做同体裁的盲测。** 分别准备真实聊天和真实技术文档，各自有人写和模型写的留出集，按会话划分而非逐句随机。先报告每类误命中/漏检，再决定是否调阈值或发布数字分；不扩大禁词表、不让模型自评。
3. **多路由轮次单列。** 目前整轮按最后确认的 route 归组；同轮换模型时不能把全部信号归咎于最后模型。先记录无原文的每路由调用计数，再评估是否值得展示细分。

## 上线复核 · 10:23（上海时间）

仅热重载 `@local/dsh-reply-quality`；管理器恢复 enabled，未重启桌面。正式目录测试 22/22 通过。运行中的 `/api/reply-quality/status?limit=30` 回读 `summaryVersion=2`、32 轮、完成空答 1、其他原因无正文 5、最近 30 行；32 轮均属旧口径，因此新版流信号分母为 0，界面应显示 `—`。手动修复命令仍注册。部署未改会话历史、旧日志或其他插件。管理器同时报告其余两个既有插件 `session-persona-astra` 和 `prompt-inherit` 的加载警告，本轮没有处理它们。

本轮为 9 个既有文件和 6 个新增文件逐个核对改前/改后 SHA-256；清单与统一差异分别保存在还原点根目录的 `source-manifest.json`、`review.diff`。已知局限：正在打开的面板若仍用旧资源可刷新页面，本次没有实测用户窗口的最终渲染。

## 回滚

源码回退按本轮 `source-manifest.json`（在还原点根目录）逐文件核对 SHA-256。只恢复“本次改动且仍匹配部署哈希”的旧文件；只移除本次新增且无人再改的文件。任一哈希不一致先停。随后用插件管理器重载 **仅** `@local/dsh-reply-quality`。不复制/删除 `data`，不改活动会话、模型、人格或其他插件。恢复 v1 主程序会恢复旧统计语义；已写 v2 数据仍保留，不代表发生新的故障。

## 2026-12-02 下午：日志保护、对话方反馈、留出评估

承接上午的审查。这一轮只加两样可验证的东西，并如实报告评估边界。

### 日志写入（改动：`lib/turn-log.js` 新增，`lib/store.js`、`lib/index.js`）

- 旧版轮转直接 `writeFileSync` 覆盖，异常被吞；读失败返回空数组，面板会显示成"零记录"。
- 新版：追加后写临时文件 + `fsync` + `rename` 原子替换；轮转前核对大小/时间，期间有并发追加就中止；临时文件 `wx` 独占创建，不覆盖猜名文件；失败清理自己的临时文件。
- 坏行（非 JSON、非行对象、坏 UTF-8、断尾）计数保留，**轮转暂缓**，不删原文件；追加时若末尾缺换行先补一个。
- 读失败返回 `503 log-unavailable` 和健康计数，不冒充空库。
- 验收：`bench/turn-log.test.mjs` 7 项，覆盖磁盘满、rename 被拒、fsync 失败、并发追加、坏行、独占创建、首跑为空。全部通过。

### 对话方反馈（改动：`lib/scores/reader-feedback.js` 新增，`lib/checks/empty.js`、`lib/store.js`、`client.js`）

- 只认：同一会话、紧跟上一条已完成回复、该轮第一句、且带真实 `source.rpcId` 的用户消息。
- 方向：明确说"像人/像真人/不像AI/有人味/像人话"→ +1；"不像人/没人味/像AI/AI味"→ −1。
- 问句、请求、转述、引号内、代码内、双重否定、混合评价、超长文本 → 0。
- 反馈记在**被评价的那条回复**上，不记在评价者轮次；只存方向、分值和轮号，不存评价原话或评价者身份。
- 分数只做展示：`baseScore → adjustedScore`（0–100 夹紧），不改模型行为、不触发重写。
- 验收：`bench/reader-feedback.test.mjs` 5 项，含"这次回复很有人味"漏判已修复后通过；全量 33 项通过。

### 留出评估（协议 `PROTOCOL.md`，脚本 `holdout.py`、`evaluate.mjs`）

规则先冻结再跑，未因结果调阈值。

- 文档：C-ReD paper，人类 500 摘要 + 500 引言，deepseek-v3 同 id、同 category 配对。
  - 摘要：人类误报 0.6%（3/500），模型检出 **0%（0/500）**。
  - 引言：人类误报 0.4%（2/500），模型检出 **6%（30/500）**。
  - 结论：模板证据层在技术文档上**缺乏区分度**。低误报不是因为它准，而是文档里本来就没有这些句式。这支持"文档不套聊天规则"，不支持把它当文档检测器。
- 聊天：LCCC 原始对话 + MSDE 模型生成，只有 **2 个**上下文能精确对齐并配对；按协议只报计数，**不出检出/误报结论**。要评估聊天侧，需要同题人类/机器回复配对，公开数据没有提供足够量。

### 上线

与上午相同的做法：先逐文件 SHA-256 预检，应用补丁后逐文件复核；只热重载 `@local/dsh-reply-quality`，不重启桌面、不动会话历史和旧日志。部署后运行中 API 回读 `storage` 与 `summaryVersion`，并确认 `readerFeedback` 只出现在被评价行。

## 2026-12-02 下午晚些：三包合一

把 `dsh-reply-quality`、`dsh-yubagu`、`dsh-loop-guard` 合成一个包 `@local/dsh-reply-suite`，一个 `cordis.patch.yml` 挂三行：

- `reply-quality` → `lib/index.js`：观察器、面板 API、`/loop-repair`。
- `yubagu-panel` → `lib/yubagu.js`：手查词表；原 `lib/store.js` 改名为 `lib/yubagu-store.js` 避免与观测存储重名。
- `loop-guard` → `lib/loop-guard.js`：流观察。顺手修掉硬编码日志路径：现在按 `DSH_HOME` 解析，隔离测试不会写进桌面真实日志，生产仍落在 `~/.dsh/loop-guard-observation.log`。
- 浏览器半端合成一个 `client.js`，注册两个设置页（回复质量 / 鱼八股手查）。

数据：`turns.jsonl`、`ledger.json`、`yubagu.log` 复制到新包 `data/`，词表放包根；旧包目录与数据原样保留。三个旧包先从 profile 卸载，再装新包；旧 `reply-quality` 行是 profile 直接插入、管理器管不到，按管理器提示直接改 `cordis.patch.yml` 移除旧行（改前快照在 `C:\DSH备份\reply-suite\profile\`）。

验证：36 项测试（33 观测/反馈/日志 + 2 载入 + 1 匹配）在新包目录通过；隔离 Web 冷启动挂三行，真实跑两轮对话，三行 active、两个设置页、两个 API、loop-guard 日志落在隔离 home；正式切换后运行中 `/api/reply-quality/status` 回读 42 轮、`storage.ok`、`/api/yubagu/status` manual-only，loop-guard 日志继续追加。

**已知局限**：设置页第二个标签要刷新页面才出现——旧页面内存里仍是旧 bundle，Host 端已全部切换。回滚：把旧三个包重新装回、恢复改前的 `cordis.patch.yml`，数据不用搬（旧目录还在）。

## 2026-12-02 收尾：发布形态（整包 / 单行）

三行互不 import（`index.js` 链、`yubagu.js` 链、`loop-guard.js` 链各自独立），所以同一个包能装成整包或只开一行。发布脚本 `build-release.mjs` 生成四个变体：

| zip | patch 行数 | client |
|---|---:|---|
| `dsh-reply-suite-1.0.0-full.zip` | 3 | 两页 |
| `dsh-reply-suite-1.0.0-observer.zip` | 1 | 只回复质量页 |
| `dsh-reply-suite-1.0.0-yubagu.zip` | 1 | 只鱼八股页 |
| `dsh-reply-suite-1.0.0-loop-guard.zip` | 1 | 无界面 |

产物在 `F:\DSH\out\发布\dsh-reply-suite\`。每个变体在本目录跑过 `bench/*.test.mjs test/*.test.mjs`：full/observer 36 项、yubagu/loop-guard 35 项，全过。`wordlist.json` 换成通用示例词表；`test/match.test.mjs` 改为内联测试词表，不再依赖生产词表的具体条目。

已知取舍：单行包仍带完整 `lib/`（三行代码都在），只是 patch 与界面按变体裁剪；装单行后再改成整包，只需换 `cordis.patch.yml`。

## 2026-12-02 成品化

补齐发布件，包现在可以直接发：

- `LICENSE`：MIT。
- `locale/zh.json`、`locale/en.json`：`meta.title` / `meta.description` / `meta.detail`，插件管理器与详情页读得到。
- `icon.svg`：36×36 气泡加三条梯度线，无文字。
- `docs/DETAIL.md` + `docs/preview.svg`：640×300 无文字插图（对话与量表），供详情页单图展示。
- `install.cmd` / `install.sh`：探测 DSH 安装目录后 `dsh plugin --profile desktop add link:<本目录>`；失败时回落到"应用内插件页添加本地目录"。
- `package.json`：新增 `license`、`keywords`、`./locale/*.json`、`./icon` 导出；`files` 补 `test`、`docs`、`locale`、`icon.svg`、`LICENSE`、安装脚本。
- `.gitignore`：排除 `data/`、`*.zip`、`node_modules/`、`*.bak-*`、本机 `wordlist.json`。
- 本地 git 仓库 `main` 分支，44 个文件纳入版本控制；本机词表与历史 `.bak` 已移到 `C:\DSH备份\reply-suite\personal\`，不进仓库。

发布 zip 重建为四个变体（`F:\DSH\out\发布\dsh-reply-suite\`）：full / observer / yubagu / loop-guard，每个都带 locale、图标、详情页和安装脚本；四个变体各自跑 `bench/*.test.mjs test/*.test.mjs`，36/36、36/36、35/35、35/35 全过。

已知局限：`install.cmd` 依赖桌面版 CLI 可用；桌面 profile 由 Electron 管理时可能拒绝命令行安装，脚本会提示改用应用内插件页。locale 与详情页的实际渲染没有在用户窗口里点开验证。

## 2026-12-02 发布上线

- 仓库：https://github.com/seinan27/dsh-reply-suite（公开，MIT，main）
- Release：v1.0.0「1.0.0 — 回复质量套件」，Latest，已发布
- 资产四个，全部 `uploaded`：`dsh-reply-suite-1.0.0-full.zip` / `-observer.zip` / `-yubagu.zip` / `-loopguard.zip`
- 正文已注明：loop-guard 变体文件名是 `dsh-reply-suite-1.0.0-loopguard.zip`（去掉连字符）。原因：GitHub 对之前失败上传留下的同名占位持续报「already exists」，改名绕过；API 与下载链接均确认其余三个正常。
- 页面 Assets 计数曾显示 6，API 只返回 4，属页面缓存；以 API 的 `state: uploaded` 为准。

交接与执行：发布由另一会话（session-d71e3ca9）建仓库、发 Release、传前三个资产；该会话在补第四个资产时反复自催促并停住，loop-guard 由本会话接手——Edge 里直接选改名件上传、在 Release 正文补文件名、保存并线上核验。未使用任何 API token（本机没有 gh 登录，也没有 GITHUB_TOKEN）。
