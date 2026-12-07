# @search-agent/core-grounding

grounding 策略插件（`strategies` id：`grounding`）。

## 角色

从最终答案中抽取所有 URL（markdown 链接 / 尖括号 / 裸链），用 `core-contracts` 的 `normalizeUrl` 归一化后，逐一对照**允许集**（`citations` 全部 URL + 用户问题中的 URL）。允许集之外的 URL 即「伪造链接」违规。违规时请求一次 revision（列出违规链接、要求删除或替换为真实来源）；修正后仍违规则原样返回，并在结果 `diagnostics.groundingViolations` 记录。答案是否「至少含一个引用」仅作辅助检查，不是主判定。

## 依赖

仅 `core-contracts` 与 `core-hooks`。
