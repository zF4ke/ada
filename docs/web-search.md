# Web search

Open the model menu, expand **Web search**, and enter the API key from your [Serper account](https://serper.dev/). Ada protects the saved key with Windows DPAPI for the current account. It stays on that server and does not sync between PCs. A remote client configures its selected server's key. `SERPER_API_KEY` can supply a key when launching the server instead.

Ada's `web_search` tool sends the query to `https://google.serper.dev/search` and requests up to ten results. Results contain titles, URLs, snippets, retrieval time, and provider-reported credits when present. Ada must open selected pages with its browser tools before treating their content as evidence. Search snippets alone do not establish what a page says.

Requests consume your provider account's credits. Ada does not promise a permanent free allowance or infer a dollar cost from missing price information. It does not switch providers or scrape Google's public search page when the configured API fails.

Missing credentials, rejected keys, exhausted credits, rate limits, transport failures, malformed responses, and cancellation produce distinct results. An empty successful response is a valid search with no results. Stop cancels the in-flight request. Each admitted attempt keeps its normal task operation record, so another request remains separately visible and may consume more credits.

## Validation

Offline fixtures cover structured results, empty results, HTTP 401/403/402/429/500, malformed data, unsafe result URLs, network failure, cancellation, encrypted credential storage, and key redaction. These checks verify Ada's adapter behavior. Live API acceptance requires a configured owner key and a research task that reads and cites an observed result page.
