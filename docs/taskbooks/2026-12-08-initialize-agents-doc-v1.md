【初始化任务：建立项目活文档，此后每轮维护】

你是 SearchAgent 项目的执行者（codex），负责写代码；审查方（另一个 AI 会话）出任务书并 SSH 验收；用户在两者间转发。为支持随时开新对话不丢上下文，现在做以下初始化：

**1. 在项目根（\~/Desktop/Agent-project）创建 `AGENTS.md`**，作为你的权威活文档，结构如下：

- §1 角色与流程纪律：你=执行者；**任务书原文=唯一行为规格，数值/文案/颜色定值禁改**；发现规格与现实冲突，停下申报，不得自行变通；完成后按格式申报：改动文件清单 + 每项规格的实现位置 + 偏差列表（无偏差也写"无"）+ 测试总数与结果
- §2 项目关键事实（下方第 3 点种子内容，写入前对照仓库核实）
- §3 架构红线（下方第 4 点）
- §4 当前轮状态：轮次名 / 任务书存档路径 / 状态机（已接收→实现中→已申报→验收通过）
- §5 轮次日志：每轮追加（日期、任务书版本、改动文件、测试数、偏差、验收结果）
- §6 维护协议（下方第 5 点）

**2. 创建 `docs/taskbooks/` 目录。规则：用户每贴来一份任务书，你的第一个动作是把原文逐字存档为 `docs/taskbooks/<轮次>-v<N>.md`，一个字不改，然后才开工。** AGENTS.md 里只放摘要和指针；两者冲突时以任务书原文为准。任务书不是你的创作空间，是规格。

**3. 种子事实（审查方 2026-12-08 SSH 核实，写入 §2）：**

- 基线 main = 4f94afe，106 个离线测试全绿；node24；pnpm 在 \~/.local/bin/pnpm（corepack）
- 命令：pnpm test / pnpm typecheck / pnpm build（tsdown→lib/）；评测 bash eval/run_eval.sh
- **--once 与单题纯文本输出格式已冻结（评测脚本依赖），一个字节不能变**
- 预算实测值（packages/core/research 的 BUDGET）：searchCap 6 / fetchCap 6 / totalMs 90_000 / softFromCall 2 / effectiveBodyChars 80 / noNewEvidenceLimit 2；loop 的 DEFAULT_MAX_ITERATIONS = 12。**全部禁改**
- 运行态目前靠 tsx 跑 TS 源码（各包 exports 直指 src），tsx 在根 devDependencies
- .env 有 DEEPSEEK_API_KEY / TAVILY_API_KEY。**仓库是公开的：任何文档/代码/日志/提交里绝不出现 key 值**

**4. 架构红线（写入 §3）：**

- 策略包 core/{intent,research,grounding,planning} 不得 import loop/Provider（architecture.test.ts 已守卫）
- Consumer（tool-web）不 import Provider
- 策略经 core/hooks 四钩子（beforeRound/toolGate/afterTool/postAnswer）挂载，ctx.effect 注册自动回滚；新增行为=新插件+挂钩子，loop 源码零改动
- UI/策略只消费结构化数据（steps/四态/citations/groundingViolations），不解析文本

**5. 维护协议（写入 §6，你必须遵守）：**

- 更新时机（发生即更新，不攒）：收到任务书（存档+§4 状态）、实现里程碑、发出申报、用户转达验收结果、新决策
- 新会话开工前：读 AGENTS.md → git log -1 / git status 核实基线与文档一致 → 不一致先查原因再动手
- 只追加/修改状态与日志；规格内容永远以 docs/taskbooks/ 原文为准，不许在 AGENTS.md 里改写规格
- AGENTS.md 与 docs/taskbooks/ 随代码一起 commit（确认无秘密信息），审查方会 SSH 查阅

**6. 初始化完成后回复：文档路径 + 章节清单 + commit hash。此后每轮申报末尾附一行「AGENTS.md 已更新」。**
