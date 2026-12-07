# @search-agent/web-search-deepseek

DeepSeek Search API 搜索 Provider（web seam）。

`POST https://api.deepseek.com/v1/tools/search`，Bearer `DEEPSEEK_API_KEY`，body 仅 `{query, count, need_content:false}`，10s 超时。按状态码映射 error_type（401 auth / 402 quota / 400/403/404/413 request / 408 timeout / 429 rate_limited / ≥500 server），仅 timeout/408/429/5xx/网络异常重试一次（0.5s）。provider 内按 `rerank_score` 降序截 `max_results`，绝不跨源比较。

开关 `DEEPSEEK_SEARCH_ENABLED`（默认 true），无 Key → `missing_api_key`。
