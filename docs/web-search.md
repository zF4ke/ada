# Web search

Connect your Serper account in **Settings > Connections**. The key stays protected on that server. `SERPER_API_KEY` is available for environment-based setup.

Ada searches for leads, then reads relevant sources. Indexed snippets can support a narrow, attributed claim when direct access fails, but cannot establish live counts, complete coverage or absence.

If a public page returns HTTP 403, Ada can try anonymous Jina Reader. Only exact HTTPS URLs returned by a successful search in that task are eligible. URLs with credentials, query strings, private hosts or custom ports are excluded. Direct owner links are not forwarded. The reader receives the public URL without account credentials, cookies, task text or conversation history. Ada requests no cache storage and mechanical Markdown without image interpretation.

Hosted copies retain the failed direct status and the reader's transport status separately. Their publisher status, completeness and freshness remain unverified. Ada keeps the reader's response bytes and qualifies the evidence; current API data still needs direct verification. A failed or rate-limited fallback ends without automatic retries.

Requests can consume your provider credits. Ada does not invent a dollar amount when pricing is unknown or silently switch providers when the API fails.

Missing credentials, rejected keys, exhausted credits, rate limits and transport failures have different results. A successful empty search means no results were returned. Stop cancels an in-flight request.

Offline fixtures cover these cases, response validation and key redaction. A live provider check needs a configured account and an observed result page.
