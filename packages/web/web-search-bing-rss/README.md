# @search-agent/web-search-bing-rss

Bing RSS 搜索 Provider（web seam）。

`GET https://cn.bing.com/search?q=<quote_plus>&format=rss`，UA 仿真，无 Key，8s 超时。解析 `.//item` 的 title / link（归一化）/ description（剥 HTML 取纯文本、截断 200）/ pubDate（→published），title 或 link 缺失丢弃，`source='bing'`，凑满 max_results 停。仅 timeout/429/5xx/网络异常重试一次（0.5s）。
