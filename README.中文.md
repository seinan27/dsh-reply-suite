# dsh-reply-suite[回复质量套件]

[English](./README.md) | [简体中文](./README.中文.md)

一个包，三行插件，两个设置页：

| 行 | 入口 | 干什么 |
|---|---|---|
| `reply-quality` | `lib/index.js` | 回合观测、面板 API、`/loop-repair` 人工历史修复 |
| `yubagu-panel` | `lib/yubagu.js` | 设置里手动查词表命中，不参与模型对话 |
| `loop-guard` | `lib/loop-guard.js` | 观察 `llm/stream` 的重复、结束原因、推理/正文长度，写 `~/.dsh/loop-guard-observation.log`，只记录不截断 |

设置 →「回复质量」和「鱼八股手查」两页。数据都在本包 `data/`：`turns.jsonl`（观测）、`ledger.json`（手查账）、`wordlist.json`（词表）。

## 回复质量怎么读

- **完成但空答**：有真实用户输入，`turn/end=completed`，最后没有助手正文。中止、错误、达到预算等无正文另列。
- **推理重复、只产推理即正常停止、长停顿**：每项按轮去重，分母是 `signals.assessedTurns`。旧行无法重算，标旧口径；`—` 表示没有可测样本。
- **对话方反馈**：对方明确说“像人 / 不像人”评价上一条回复时记 ±1；只存方向、分值和轮号，不改行为。
- **语风**：四类模板证据（需求确认、模板分步、固定总结、万能帮助）。文档、未知体裁、空答不出聊天参考分；技术文档实测几乎检不出，所以别拿它判文档。
- 观测和评分只记数，不加提示、不截断、不重试。

## `/loop-repair`

空闲的原生 Flash 会话里输入，只预览：整段有效历史里选一个覆盖重复最多的安全区间（同一路由、工具配对完整），显示覆盖率、tokens 和大致的取舍；给确认码后才在下一条人工消息前压缩旧轮次。不截断输出、不改思考档和采样、不重跑工具。摘要用同一路由、消耗额度、有损；原文仍在日志。`/loop-repair cancel` 撤销未执行的预约，`status` 看结果。

## 整包还是单行

同一个包，四个 `cordis.patch.yml` 变体：

| zip | 启用哪几行 | 设置页 |
|---|---|---|
| `dsh-reply-suite-1.0.0-full.zip` | 三行全开 | 回复质量 + 鱼八股手查 |
| `dsh-reply-suite-1.0.0-observer.zip` | 只 `reply-quality` | 回复质量 |
| `dsh-reply-suite-1.0.0-yubagu.zip` | 只 `yubagu-panel` | 鱼八股手查 |
| `dsh-reply-suite-1.0.0-loop-guard.zip` | 只 `loop-guard` | 无（只写日志） |

三个插件行互不 import，装哪个都不影响另外两个能不能用。装完要临时停某一行：插件管理器里禁用该行，或在行上写 `disabled: true`。`wordlist.json` 是示例词表，按自己的说话习惯改；数据在包内 `data/`。

## 安装

两种方式，任选：

1. **应用内**：设置 → 插件 → 添加插件，选这个文件夹。
2. **命令行**：`install.cmd`（Windows，自动探测安装目录，或把 DSH 安装目录作为第一个参数）；macOS / Linux 用 `./install.sh <dsh 路径>`。

也可以直接从 GitHub 装，钉在 tag 上，不会跟着 `main` 漂：

```bash
dsh plugin --profile <profile> add 'github:seinan27/dsh-reply-suite#v1.0.0'
```

装完重载或重启应用，在插件页启用 `dsh-reply-suite`。整包默认三行全开；只要其中一项，用对应单行 zip 或禁用另外两行。

## 数据与 API


- `GET /api/reply-quality/status?limit=30`：`summaryVersion=2`，含 `storage` 健康状态（`snapshot`、`invalidRows`、`failures`、`lastFailure`）。读失败返回 `503 log-unavailable`，不冒充零记录。
- `GET /api/yubagu/status`：手查面板数据；`POST /collide` 手查。
- 日志追加失败、轮转失败、坏行都可见；坏行保留、轮转暂缓，不删原文。
- `npm test`（或 `node --test bench/*.test.mjs test/*.test.mjs`）：观测、反馈、日志故障、历史选段、手查契约。不联网。

## 从三个旧包合并

2026-12-02 由 `dsh-reply-quality`、`dsh-yubagu`、`dsh-loop-guard` 合并。源码与数据保留在本机备份目录；旧包目录未删除。`loop-guard` 日志路径保持不变，旧日志继续可读。
