# @search-agent/core-hooks

策略钩子 seam（`ctx.hooks`）。

## 角色

定义 `RunState` 与四个类型化钩子（`beforeRound`、`toolGate`、`afterTool`、`postAnswer`），以及登记它们的 `HooksService` 接口。策略插件（M2 的意图门、预算、grounding 等）**只依赖本包**，永不依赖 `core-agent-loop` 实现包；`agent-loop` 实现并消费该接口。

## 钩子

- `beforeRound(state)`：每轮 LLM 请求前；可注入 system 附加 / 追加 user 消息 / 强制作答。
- `toolGate(call, state)`：工具执行前；可放行或拒绝（拒绝回填为工具错误消息）。
- `afterTool(call, outcome, state)`：工具执行后；纯观察，无否决权，返回 void。
- `postAnswer(final)`：最终回答产出后；可请求一次无工具修正。

## 状态

M2 第 0 步实现。
