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

当前仅完成 **M0：环境与仓库初始化**，各目录为占位骨架，尚未实现任何业务功能。
