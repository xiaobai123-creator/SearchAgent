# @search-agent/core-planning

模糊查询规划策略插件（`strategies` id：`planning`）。

## 角色

当问题为 origin/梗/谐音/绰号类（`classifyQuestion` 的 `required && categories.origin`）时，在首轮 `beforeRound` 用 `systemAppend` 注入规划指令：让模型在首次 `web_search` 前，先把模糊问题改写成 2~3 个互补查询词（精确短语、人物+梗、出处/原视频/最早/梗解释、可能的同音字或正确实体名），并加当前年份/月份时间限定词提升新鲜度；候选理解只用于构造检索，不得当作事实回答。不额外调用 LLM。

## 依赖

仅 `core-contracts` 与 `core-hooks`。
