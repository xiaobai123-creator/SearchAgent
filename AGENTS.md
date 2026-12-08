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

> 审查方 2026-12-08 SSH 核实。写入前已对照仓库逐项核对一致。

- **基线**（最近一次更新见 §5）:`main = 92464a8`;离线测试 **126 个全绿**;node **v24.22.1**;pnpm 在 `~/.local/bin/pnpm`(corepack, 12.26.0),全局命令 `searchagent` 已 `pnpm add -g .` 注册。
- **命令**:
  - `pnpm test`（vitest run）
  - `pnpm typecheck`（tsc）
  - `pnpm build`（tsdown → `lib/`）
  - 评测:`bash eval/run_eval.sh`（题库 `eval/web_eval_cases.json`,已入库;运行产物 `results-*`/`run-*.log`/`runner.out`/一次性脚本已 gitignore）
- **`--once` 与单题纯文本输出格式已冻结**（评测脚本依赖 `pnpm dev -- "$q"`）,**一个字节不能变**。
- **预算实测值**（`packages/core/research/src/index.ts` 的 `BUDGET`）:**全部禁改**
  - `searchCap: 6`
  - `fetchCap: 6`
  - `totalMs: 90_000`
  - `softFromCall: 2`
  - `effectiveBodyChars: 80`
  - `noNewEvidenceLimit: 2`
  - loop 的 `DEFAULT_MAX_ITERATIONS = 12`（`packages/core/agent-loop/src/index.ts`）**禁改**
- **运行态**:目前靠 **tsx 跑 TS 源码**（各包 `exports` 直指 `./src/index.ts`;tsx 在根 `devDependencies`）。
- **密钥**:`.env` 有 `DEEPSEEK_API_KEY` / `TAVILY_API_KEY`。**仓库公开——任何文档/代码/日志/提交里绝不出现 key 值。**

---

## §3 架构红线

1. 策略包 `core/{intent,research,grounding,planning}` **不得 import loop/Provider**（`apps/tui/tests/architecture.test.ts` 已守卫）。
2. Consumer（`web/tool-web`）**不 import Provider**。
3. 策略经 **`core/hooks` 四钩子**（`beforeRound` / `toolGate` / `afterTool` / `postAnswer`）挂载,用 `ctx.effect` 注册自动回滚。**新增行为 = 新插件 + 挂钩子,loop 源码零改动**。
4. UI / 策略只消费**结构化数据**（`steps` / provider 四态 / `citations` / `groundingViolations`）,**不解析文本**。

---

## §4 当前轮状态

| 项 | 值 |
|---|---|
| 当前轮次 | M3 收尾打磨轮 v2（+v2.1 增补） |
| 任务书存档 | `docs/taskbooks/2026-12-08-m3-polish-v2.md`、`docs/taskbooks/2026-12-08-m3-polish-v2.1-amendment.md` |
| 状态机 | 已接收 → 实现中 → 已申报 → 验收通过（当前:**已申报**） |

> 每轮更新此行:轮次名 / 任务书存档路径 / 状态。

---

## §5 轮次日志

> 每轮追加:日期、任务书版本、改动文件、测试数、偏差、验收结果。

| 日期 | 轮次 / 任务书版本 | 改动文件 | 测试数 | 偏差 | 验收 |
|---|---|---|---|---|---|
| 2026-12-09 | M3 打磨 v2 + v2.1 | TUI 主题/banner/命令/全局安装；三 seam 只读（WebRuntime.searchAvailability、DeepSeekAdapter.describe、LlmRuntime.describe）；extract 标题回退链；bin/install.sh、package.json(name→searchagent, 0.1.0) | 126 全绿 | 3 项（见申报：`pnpm link --global`→`pnpm add -g .`；spinner/banner 颜色取最近角色；profile 写法为 install.sh 追加 PNPM 段） | 待审查方 SSH 验收 |
| 2026-12-08 | 初始化:活文档（本任务） | `AGENTS.md`、`docs/taskbooks/2026-12-08-initialize-agents-doc-v1.md` | 106（未改代码） | 无 | 待审查方确认 |
| 2026-12-07 | M3 交互式 TUI（历史，`4f94afe`） | `apps/tui/src/{main,index,view-model}.ts`、`apps/tui/src/ui/{App,StepList}.tsx`、`packages/core/agent-loop/src/index.ts`、`packages/core/grounding/src/index.ts`、`packages/core/hooks/src/index.ts`、`packages/core/llm/src/index.ts`、测试 | 106 全绿 | 无 | 已推送 |
| 2026-12-07 | M2 阶段2 多源/SSRF/媒体/planning（历史，`5d852c1`） | 多个新增包与改动 | 83 全绿 | 3 项（已批准） | 已推送 |
| 2026-12-07 | M2 修复 400 自愈（历史，`b1ce89c`/`e9523fa`） | sanitize + self-heal + eval 产物 untrack | 90 全绿 | 无 | 已推送 |
| 2026-12-07 | M2 阶段1 三策略（历史，`091db34`） | intent/research/grounding | 45 全绿 | 无 | 已推送 |
| 2026-12-07 | M2 第0步 钩子面（历史，`96b8a16`） | core/hooks + createApp | 25 全绿 | 无 | 已推送 |

> 说明:上表 M0–M3 为初始化前的历史轮次,从本轮起逐轮维护。

---

## §6 维护协议（必须遵守）

### 每轮收尾流程（固定顺序，缺一不可）

1. 实现 + 自测:`pnpm typecheck` / `pnpm test` / `pnpm build` 全绿。
2. 更新本文件 §4 状态与 §5 日志(发生即更新)。
3. `git status` 过目变更与未追踪文件(排除 .env / 日志 / 产物)。
4. `git add` 所需文件 → `commit` → **`git push origin main`**。
5. 核对 `git ls-remote --heads origin` 与本地 `HEAD` 一致,确认 `## main...origin/main` 无领先/落后。
6. 才发出申报 / 停下等验收。**未推送 = 未完成。**

### 更新时机（发生即更新,不攒）

- 收到任务书 → 存档 + 更新 §4 状态
- 实现里程碑 → 更新 §4/§5
- 发出申报 → 更新 §4/§5
- 用户转达验收结果 → 更新 §4/§5
- 新决策 → 记录

### 新会话开工前

1. 读本 `AGENTS.md`。
2. `git log -1` / `git status` 核实基线与文档一致。
3. 不一致先查原因,再动手。

### 约束

- 只追加/修改状态与日志;**规格内容永远以 `docs/taskbooks/` 原文为准**,不许在本文件里改写规格。
- `AGENTS.md` 与 `docs/taskbooks/` 随代码一起 commit(确认无秘密信息);审查方会 SSH 查阅。
