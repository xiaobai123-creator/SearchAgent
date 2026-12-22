# SearchAgent

一个专精的**数据搜索抓取 Agent**（联网搜索 + 网页抓取 + 多模态媒体获取），用于课程期末考核的检索 Agent 跑分。

## 定位

SearchAgent 聚焦一件事：把「找数据」做扎实。它不追求通用对话能力，而是围绕检索任务打磨多源搜索、正文抓取、媒体获取与结果组织，目标是在期末检索评测中稳定跑出高分。

## 技术路线

- **语言/运行时**：TypeScript + Node.js（ESM）。
- **框架**：Cordis —— 一切皆插件，能力通过 `ctx` 服务、类型化事件与可回滚副作用装配。
- **架构**：严格对齐 [deepseek-harness](https://github.com/deepseek-ai/deepseek-harness) 的分层思想，按 **契约（Service Definition）/ Provider / Consumer / Agent Loop** 的插件化方式组织，能力可替换、可组合。

## 目录分层

```
apps/tui                         终端界面入口（占位）
packages/core/contracts          共享契约与协议类型（能力 seam 定义）
packages/core/hooks              策略钩子 seam（ctx.hooks：beforeRound/toolGate/afterTool/postAnswer）
packages/core/intent             意图门策略（确定性词表，强制时效题检索）
packages/core/research           自适应检索预算策略（重复拒绝/软硬预算/90s 收尾）
packages/core/grounding          grounding 策略（伪造链接全量检测 + 一次修正）
packages/core/planning           模糊查询规划策略（origin/梗类问题注入检索规划指令）
packages/core/llm                LLM 能力契约（provider-neutral 模型调用）
packages/core/tools              工具注册表与执行管线契约
packages/core/session            会话事件日志与 session store 契约
packages/core/agent-loop         Agent 主循环驱动（默认实现）
packages/llm/llm-deepseek        DeepSeek 模型 Provider（实现 core/llm 契约）
packages/web/web                 Web 能力契约（ctx.web：搜索/抓取 seam）
packages/web/web-search          搜索 Provider（实现 web seam）
packages/web/web-fetch           网页抓取 Provider（实现 web seam）
packages/web/tool-web            模型可见的 web 工具 Consumer（web_search / web_fetch）
```

分层关系：`core/*` 定义契约与驱动，`llm/*` 与 `web/*-search`、`web/*-fetch` 是 Provider，`web/tool-web` 是 Consumer，`agent-loop` 负责把三者串起来。

## 状态

已完成 **M0：环境与仓库初始化** 与 **M1：骨架实体化 + 最小纵切片闭环**。

M1 打通了一条真实链路：用户提问 → DeepSeek(chat/completions，非流式) → `web_search`(Tavily) → `web_fetch`(readability 正文提取) → 带引用的回答。各能力按 Cordis 插件挂载：

- `ctx.llm`（`core/llm` 契约 + `llm-deepseek` Provider，流式接口位已预留）
- `ctx.tools`（`core/tools` 注册表）与 `ctx.web`（`web/web` 多 Provider seam）
- `web/web-search`(Tavily) 与 `web/web-fetch`(静态抓取 + 15s 超时) 作为 Provider
- `web/tool-web` 作为 Consumer 注册 `web_search` / `web_fetch` 模型工具
- `core/agent-loop` 驱动循环，`maxIterations`(默认 12) 硬上限防死循环

### 快速开始

```sh
pnpm install
cp .env.example .env   # 填入 DEEPSEEK_API_KEY 和 TAVILY_API_KEY
pnpm dev -- "你的问题"
```

### 交互模式 / 单题模式

```sh
pnpm dev                 # 进入交互式 TUI（答案卡片 + 检索过程可折叠）
pnpm dev -- "你的问题"    # 单题模式（纯文本输出；评测脚本依赖此格式）
pnpm dev -- --once "问题" # 同上，显式 --once
```

交互界面：每回合按「问题 → 搜索过程 → 回答卡片 → 引用行」排列，搜索过程默认展开。过程以日志流呈现：`● web-search {"query":"..."}` / `● web-fetch {"url":"..."}` 调用行、缩进结果行（`  ● web-search · 耗时 ms`，成功/失败圆点分色），并穿插模型的过程说明。回答结束后可用鼠标点击过程标题行折叠/展开（长回答时收起让回答上移），Enter / ←→ / Esc / `/all` 键盘操作保留。内容区高度受终端窗口约束并在应用内滚动（鼠标滚轮 / PgUp / PgDn / Home / End），不会向终端历史写入重复帧。
输入 `/` 弹出命令面板（↑↓ 选择、Tab 补全、Enter 执行）。

斜杠命令：`/all`（展开/收起全部检索过程）`/clear` `/help` `/model` `/quit` `/status`。

### 全局安装（任意目录运行 `searchagent`）

**当前支持：开发态全局安装（`pnpm add -g .` 将本地仓库以链接方式装到全局）。**

```sh
# 方式一：手动
pnpm install
pnpm add -g .               # 之后任意目录可执行 searchagent

# 方式二：一键脚本（会检查 node≥24 / pnpm，并处理 PNPM_HOME）
bash install.sh
```

> 说明：本轮仅保证上述「开发态全局安装」真实可用（bin 薄壳用仓库内 tsx 运行 TS 入口）。
> pnpm 12 的 `pnpm link` 已移除 `--global`，故用等价的 `pnpm add -g .`。
> 从 **npm registry 发布包**（`npm i -g searchagent`）所需的构建产物打包**尚未支持**，将在 M5 发布轮处理。

### 脚本

```sh
pnpm test        # 离线单测（契约、agent-loop、正文提取、多源合并）
pnpm typecheck   # tsc 严格类型检查
pnpm build       # tsdown 构建基线
```

> 注：`core/session` 仍为占位，会话历史由 agent-loop 在内存中维护；SSRF 防护与交互式 TUI 已完成，流式输出仍未实现。
