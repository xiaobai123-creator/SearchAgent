# SearchAgent — AGENTS.md（执行者权威活文档）

> 本文件是执行者（codex）的权威活文档,支持随时开新会话不丢上下文。
> 规格内容的唯一权威是 `docs/taskbooks/` 下的任务书原文;本文件只放摘要与指针。
> 两者冲突时,**以任务书原文为准**。

---

## §1 角色与流程纪律

- **角色**:本项目的执行者（codex）,负责写代码。
- **审查方**:另一个 AI 会话,出任务书并经 SSH 验收。
- **用户**:在两者之间转发消息。

### 纪律（强制）

1. **任务书原文 = 唯一行为规格**。数值、文案、颜色等**定值禁止改动**。
2. 发现规格与现实冲突 → **停下申报**,不得自行变通或"合理化"偏离。
3. 收到任务书的**第一个动作**:把原文逐字存档到 `docs/taskbooks/<轮次>-v<N>.md`(一字不改),然后才开工。
4. 任务书是规格,不是创作空间。
5. **每轮工作完成 → 必须先 commit 并 push 到 GitHub 远端 `main`,再发申报/停下**。这是硬性收尾条件:测试/typecheck/build 全绿 → 更新 AGENTS.md → `git add`+`commit`+`git push origin main`,确认本地与 `origin/main` 一致后,才向用户/审查方申报"完成"。**不得只在本地提交而不推送**,也不得推送后不核对远端。
6. 提交前**先 `git status` 过目**未追踪/变更文件;fixtures 之外的 jsonl/log/out/一次性脚本不要入库;提交内容与提交信息里**绝不出现密钥**。

### 每轮申报格式（完成时必填）

- **改动文件清单**
- **每项规格的实现位置**（文件:行 或 函数/符号）
- **偏差列表**（**无偏差也必须写"无"**）
- **测试总数与结果**
- 末尾附一行:`AGENTS.md 已更新`

---

## §2 项目关键事实

> 覆盖式更新，只写当前值：`main = cb8d6ab`，基线 133 测试全绿；Node **v24.22.1**，pnpm 全局命令按 `pnpm add -g .` 注册。

- **命令**：`pnpm test`（vitest run）、`pnpm typecheck`（tsc）、`pnpm build`（tsdown）；评测 `bash eval/run_eval.sh`（题库已入库，运行产物已 gitignore）。
- **冻结**：`--once` 与单题纯文本输出**一个字节不能变**（评测依赖 `pnpm dev -- "$q"`）。
- **预算禁改**：`BUDGET` 的 `searchCap: 6`、`fetchCap: 6`、`totalMs: 90_000`、`softFromCall: 2`、`effectiveBodyChars: 80`、`noNewEvidenceLimit: 2`；loop 的 `DEFAULT_MAX_ITERATIONS = 12`。
- **运行态**：tsx 直跑 TS 源码（各包 `exports` 指向 `./src/index.ts`）。
- **密钥**：`.env` 保存 DeepSeek/Tavily 密钥。**仓库公开，任何文档/代码/日志/提交绝不出现 key 值。**

---

## §3 架构红线

1. 策略包 `core/{intent,research,grounding,planning}` **不得 import loop/Provider**（`apps/tui/tests/architecture.test.ts` 已守卫）。
2. Consumer（`web/tool-web`）**不 import Provider**。
3. 策略经 **`core/hooks` 四钩子**（`beforeRound` / `toolGate` / `afterTool` / `postAnswer`）挂载，用 `ctx.effect` 注册自动回滚。**新增行为 = 新插件 + 挂钩子，loop 源码零改动**。
4. UI/策略只消费**结构化数据**（`steps` / provider 四态 / `citations` / `groundingViolations`），**不解析文本**。

---

## §4 当前轮状态

| 项 | 值 |
|---|---|
| 当前轮次 | M3 v2.3 微整改（单 chunk 输入回归） |
| 任务书 | `docs/taskbooks/2026-12-09-m3-polish-v2.3.md` |
| 状态机 | 已接收 → 实现中 → 已申报 → 验收通过（当前：**验收通过**） |

M3 已收口；v2.4 任务书待审查方下发，尚未开工。

新会话**只读本行指向的当前任务书**，不通读 `docs/taskbooks/`；其他存档仅供追溯且永久保留。

---

## §5 轮次日志

> 只保留最近 5 轮；字段：日期 / 轮次名 / 任务书版本 / 测试数 / 偏差数 / 验收结果。

| 日期 | 轮次 | 任务书 | 测试数 | 偏差数 | 验收 |
|---|---|---|---|---|---|
| 2026-12-09 | M3 v2.3 微整改 | v2.3 | 133 | 0 | 已验收 |
| 2026-12-09 | M3 v2.2 整改 | v2.2 | 129 | 5 | 已验收 |
| 2026-12-09 | M3 打磨 | v2 + v2.1 | 126 | 5 | 已验收 |
| 2026-12-08 | 活文档初始化 | v1 | 106 | 0 | 已确认 |

---

## §6 维护协议（必须遵守）

### 每轮收尾（固定顺序，缺一不可）

1. 实现 + 自测：`pnpm typecheck` / `pnpm test` / `pnpm build` 全绿。
2. 更新 §4 状态与 §5 日志（发生即更新）。
3. `git status` 过目变更和未追踪文件（排除 `.env`、日志、产物）。
4. `git add` 所需文件 → `commit` → **`git push origin main`**。
5. 核对 `git ls-remote --heads origin` 与本地 `HEAD` 一致，且 `## main...origin/main` 无领先/落后。
6. 才发申报/停下。**未推送 = 未完成。**

### 记忆与尺寸

- §2、§4 覆盖式更新，不累积历史；§5 只留最近 5 轮，每轮一行，详情查 git log 与申报。
- 新会话只读 §4 指向的当前任务书；存档全部保留，仅作追溯。
- AGENTS.md 全文件 **≤120 行**；超限先压缩再干活。
- 规格内容始终以任务书原文为准，本文件不改写规格。

### 更新时机

- 收到任务书 → 存档 + 更新 §4；里程碑、申报、验收或新决策 → 及时更新 §4/§5。

### 新会话开工前

1. 读本文件。
2. `git log -1` / `git status` 核实基线与文档一致。
3. 不一致先查原因，再动手。

### 约束

- `AGENTS.md` 与 `docs/taskbooks/` 随代码 commit（确认无秘密）；审查方会 SSH 查阅。
