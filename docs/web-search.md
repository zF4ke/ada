# Web search

Connect your Serper account in **Settings > Connections**. The key stays protected on that server. `SERPER_API_KEY` is available for environment-based setup.

Ada searches for leads, then opens relevant pages before using them as evidence. A snippet alone does not establish what the page says.

Requests can consume your provider credits. Ada does not invent a dollar amount when pricing is unknown or silently switch providers when the API fails.

Missing credentials, rejected keys, exhausted credits, rate limits and transport failures have different results. A successful empty search means no results were returned. Stop cancels an in-flight request.

Offline fixtures cover these cases, response validation and key redaction. A live provider check needs a configured account and an observed result page.
