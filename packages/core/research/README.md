# @search-agent/core-research

自适应检索预算策略插件（`strategies` id：`research`）。

## 角色

- `toolGate`：拒绝重复的 `web_search(query)` / `web_fetch(url)`（按归一化 key）；放行时回注本插件计数键（`__research`），供 `afterTool` 读到本轮计数。
- `afterTool`：按 `metadata.kind` 统计搜索命中、抓取正文有效（`bodyChars ≥ 80`）、无新增证据连续次数。
- `beforeRound`：软引导用具体计数（`search_calls`/`fetch_calls`/唯一URL/连续无新增/剩余秒数）拼进 `systemAppend`；硬收尾用 `state.startedAt` 算 90s 或搜索/抓取上限、或连续 2 次无新增 → `forceAnswer`。

## 钉死数值（旧项目实测值）

搜索上限 6、抓取上限 6（分开计）、总时长 90s、软预算自第 2 次搜索/抓取起、fetch 有效正文阈值 80 字符、连续 2 次无新增证据 → 强制作答。

## 依赖

仅 `core-contracts` 与 `core-hooks`。
