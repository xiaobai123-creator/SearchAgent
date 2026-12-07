# @search-agent/core-intent

意图门策略插件（`strategies` id：`intent`）。

## 角色

纯词表 / 正则判定，**不调用 LLM**。判断用户问题是否要求检索（时效类、发布类、溯源类、媒体产物类，或显式 URL）。当判定 `required=true` 而模型却未调用任何工具就直接作答时，经 `postAnswer` 的 `allowTools` revision 拦截一次，要求其先检索；若修正后仍不检索则放行，并在答案末尾追加「(可能不含最新信息)」标注。

## 依赖

仅 `@search-agent/core-contracts` 与 `@search-agent/core-hooks`，不依赖 `core-agent-loop` 或任何 Provider。
