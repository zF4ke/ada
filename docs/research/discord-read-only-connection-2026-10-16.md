# Read-only Discord connection

Investigated 2026-10-16. The 0.11.0 source now implements an on-demand read-only REST connection, dedicated credential UI and explicit message capture. Fake transport, loopback HTTP and native Windows credential checks cover the implementation. No real Discord account, token, live account API or third-party executable was used. Selected automatic capture and polling remain outside this implementation.

## Recommendation

Build a small Ada-owned REST adapter with protected credentials, explicit read operations, selected automatic capture, and on-demand retrieval elsewhere. Support the owner's existing DMs, group DMs and guild channels. Start with polling rather than a user Gateway session. Reuse Ada's source and knowledge revision system instead of creating a second memory store. This follows [ADR 0001](../adr/0001-local-runtime-and-revisioned-state.md).

The sources establish technical feasibility, not Discord approval. Discord's published policy forbids automated normal-user accounts outside the OAuth2/bot API and identifies possible account termination. It supplies no read-only exception. The owner's legitimate purpose does not change that published condition. [Discord policy](https://support.discord.com/hc/en-us/articles/115002192352-Automated-User-Accounts-Self-Bots)

## Official support and observed user-account behavior

Official OAuth supports basic guild listing. `dm_channels.read` requires approved-partner access, `messages.read` describes local RPC access, and `relationships.read` requires Social SDK access. These are different from submitting a normal account token. Ordinary OAuth does not establish general permission to read an account's complete message history. [Official OAuth scopes](https://docs.discord.com/developers/topics/oauth2#shared-resources-oauth2-scopes)

DiscordChatExporter implements user-token authentication, guild/channel enumeration and paginated history using REST. Its current source also handles active and archived threads. This is useful source evidence that an exporter-shaped adapter is feasible. It does not promise that every account endpoint will keep working. Source inspected at `c9f03750ff1df9baa21eb2f29174bb3ad855f1ad`. [DiscordClient source](https://github.com/Tyrrrz/DiscordChatExporter/blob/c9f03750ff1df9baa21eb2f29174bb3ad855f1ad/DiscordChatExporter.Core/Discord/DiscordClient.cs)

| Need | Candidate operation | Evidence and qualification |
| --- | --- | --- |
| Account identity | `GET /users/@me` | DCE uses it to validate user authentication. Return only identity fields Ada needs. [Source](https://github.com/Tyrrrz/DiscordChatExporter/blob/c9f03750ff1df9baa21eb2f29174bb3ad855f1ad/DiscordChatExporter.Core/Discord/DiscordClient.cs) |
| Guild and channel browser | `GET /users/@me/guilds`, `GET /guilds/{guild}/channels` | DCE implements both. Channel listing must not imply message access. [Source](https://github.com/Tyrrrz/DiscordChatExporter/blob/c9f03750ff1df9baa21eb2f29174bb3ad855f1ad/DiscordChatExporter.Core/Discord/DiscordClient.cs) |
| Existing private conversations | `GET /users/@me/channels` | Unofficial docs describe active private channels, not a complete historical DM directory. [Userdoccers channels](https://docs.discord.food/resources/channel#list-private-channels) |
| Friends and relationships | `GET /users/@me/relationships` | Unofficial docs describe relationship objects. Preserve types so blocked users and pending requests do not become friends. [Userdoccers relationships](https://docs.discord.food/resources/relationships#list-relationships) |
| Message pages | `GET /channels/{channel}/messages` | Official docs specify mutually exclusive `before`, `after`, `around` and page size 1-100. Permission constraints apply. [Official messages](https://docs.discord.com/developers/resources/message#get-channel-messages) |
| Specific message | Same listing operation with `around={message}` and exact ID comparison | DCE and discord.py-self use this because the single-message endpoint does not support user tokens. Never accept a neighboring message as the requested record. [DCE source](https://github.com/Tyrrrz/DiscordChatExporter/blob/c9f03750ff1df9baa21eb2f29174bb3ad855f1ad/DiscordChatExporter.Core/Discord/DiscordClient.cs), [discord.py-self source](https://github.com/dolfies/discord.py-self/blob/2ba64a9a997e151a9c259984e0a179b1fdf4aff4/discord/http.py) |
| Guild search | `GET /guilds/{guild}/messages/search` | Now officially documented. The endpoint requires message-history permission; application message-content rules also apply. [Official search](https://docs.discord.com/developers/resources/message#search-guild-messages) |
| Private-channel search | `GET /channels/{channel}/messages/search` | Observed user API documented by Userdoccers and implemented in discord.py-self. Treat support as provisional. [Userdoccers messages](https://docs.discord.food/resources/message#search-channel-messages), [Source](https://github.com/dolfies/discord.py-self/blob/2ba64a9a997e151a9c259984e0a179b1fdf4aff4/discord/http.py) |

## Search and coverage limits

Official guild search can return `202` while Discord builds its index. Respect `retry_after` and report pending indexing rather than zero matches. Search has a maximum page size of 25 and offset of 9975. Counts can change while messages arrive or disappear; short result pages are not a reliable completion test. Use channel-history pagination for capture, with search reserved for discovery. [Official search behavior](https://docs.discord.com/developers/resources/message#search-guild-messages)

There is version drift in observed cross-DM search. The inspected discord.py-self code contains `GET /users/@me/messages/search`. Current Userdoccers describes newer `POST /users/@me/messages/search/tabs`, plus guild/channel variants and cursor pagination. Its cross-DM variant excludes blocked authors. Do not promise complete account-wide search or silently replace GET with POST when a request fails. Initially search an explicit guild or private channel and search already captured sources locally. [discord.py-self source](https://github.com/dolfies/discord.py-self/blob/2ba64a9a997e151a9c259984e0a179b1fdf4aff4/discord/http.py), [Observed search endpoints](https://docs.discord.food/resources/message#search-user-messages-by-tab)

Userdoccers identifies its documentation as unofficial. Its repository was inspected at `01624d9b7a75cd8b1e838e009b434d108d9fcdff`. Use it to select testable hypotheses. [Repository](https://github.com/discord-userdoccers/discord-userdoccers)

The Discord-Datamining repository compares Canary JavaScript builds. Its README warns that entry-file diffs miss chunk-file changes and may only show renaming. Use it to investigate a specific protocol change, not as a complete API contract or a dependency Ada executes. [Datamining repository](https://github.com/Discord-Datamining/Discord-Datamining)

## Proposed first phase

1. Accept a manually supplied token through a dedicated connection setting and save it through the OS-backed credential store. Never put it in conversation text, knowledge sources, SQLite configuration JSON, command arguments, logs or model tool results. Store only a credential reference in connection records. A credential-save failure must leave the connection disconnected.
2. List guilds, accessible channel metadata, active private conversations and relationships. Allow the owner to select individual channels or guilds for capture. A selected guild includes eligible child channels under an explicit rule, with exclusions and separate thread enumeration. Show pending or inaccessible channels and the last successful capture time.
3. Expose typed tools for browse, history, message lookup and scoped search. Keep credential access inside the adapter. On-demand reads retain their origin as observed tool results; automatic capture retains each message as a source with account/channel/message identity, authorship, timestamps, references and attachment metadata.
4. Capture selected channels on a modest configurable interval. Keep durable per-channel cursors, process bounded pages, and commit sources and cursor advancement together. On restart, continue from committed progress. Use a captured upper boundary and progress checks so activity during a scan cannot keep it running forever. Deduplicate by message identity and a stable content fingerprint.
5. Re-read a recent overlap window to detect edits. Keep changed payloads as knowledge revisions. An `after` cursor alone cannot discover edits to old IDs or deletions. Mark coverage honestly; polling is not a complete edit/deletion audit. Never infer deletion from a failed search, a permission error, or absence from one page.

These are design recommendations. They extend Ada's [existing Discord import evidence rules](discord-import-format.md) and source/revision vocabulary in [CONTEXT.md](../../CONTEXT.md).

Discord's Gateway documents create, update, delete and bulk-delete events. A later user-session implementation would need explicit subscription, resume, gap and reconciliation behavior. Receiving those events online would still not establish complete history during an unrecoverable offline gap. Keep this out of the REST first phase. [Gateway events](https://docs.discord.com/developers/events/gateway-events#messages)

Attachments need their own retention choice. Discord attachment CDN URLs expire and message retrieval provides refreshed URLs. Retain message and attachment IDs and availability separately; an expired URL does not mean the message was deleted. Download selected attachments into managed storage with size limits and without forwarding the Discord token to CDN hosts or redirects. [Signed attachment URLs](https://docs.discord.com/developers/reference#signed-attachment-cdn-urls)

## Enforce read-only access in code

Use an exact method/path allowlist with validated snowflake IDs and bounded query fields. Production accepts only the configured Discord API origin. Refuse redirects, arbitrary URLs, arbitrary authenticated requests and all non-GET methods. The first-phase allowlist excludes search/tabs, DM creation, acknowledgements, typing, presence, reactions, joining, relationship updates, account settings and sending. A model cannot expand it through a tool argument. Adding a read operation requires adapter code and tests, even if it uses GET.

Do not adopt a full self-client whose startup may acknowledge messages, change presence, preload data or perform other incidental operations. Keep the adapter independent of login scraping, token extraction, browser profile inspection, CAPTCHA handling and client fingerprint impersonation. Manual account repair remains outside its tools.

Honor Discord's rate-limit buckets and fractional retry delays. Bound retries, page counts and bytes. Stop on invalid credentials; suspend inaccessible channels rather than retrying permission failures indefinitely. The documented 50 requests/second figure is for bots and is not a safe budget for this account adapter. [Official rate limits](https://docs.discord.com/developers/topics/rate-limits)

Protecting the token does not encrypt imported conversations. Before storing real account data, verify separately how Ada protects SQLite, journals, managed assets, backups, replicas and diagnostics. This research does not claim that current storage is encrypted.

## Fake-server validation

No real account or inference is needed for these checks. Inject a transport for tests; do not let production connection settings override the trusted origin.

- Assert every allowed operation's method, path, query bounds and sanitized output. Reject encoded path traversal, arbitrary hosts, redirects, non-GET methods and unknown endpoint shapes before dispatch.
- Use a sentinel secret and assert it never appears in returned errors, traces, persistence, model-visible data or attachment requests. Test save failure, rotation, disconnect and invalid-token suspension.
- Exercise history pages with string snowflakes above JavaScript's safe-integer range, overlapping pages, out-of-order records, duplicate delivery, an empty page, no progress, an interrupted transaction and restart. Verify the capture boundary and cursor do not lose messages.
- Return neighboring messages for `around` lookup and ensure Ada rejects the ID mismatch. Exercise edits in the overlap window, old edits outside coverage, permission loss and unavailable attachments without false deletion claims.
- Exercise `202` indexing, fractional `429`, a global rate limit, permission denial, malformed JSON, timeout, cancellation and a changing search count. Verify bounded retries and explicit partial coverage.
- Test guild/channel selection, exclusions, inaccessible threads, relationship types and account changes. Confirm captured third-party messages remain source evidence and cannot become executable owner instructions merely by import.

Live qualification is a later owner-triggered step with the owner supplying credentials through the finished setting. Public code inspection and fake fixtures establish adapter behavior; they cannot certify current account access, enforcement risk or undocumented endpoint stability.

## Implementation contract recheck, 16 October 2026

Reopened the official documentation and pinned DCE source during implementation. No account request or token access was involved.

- Channel history allows 1-100 messages, defaults to 50, and returns the newest first. Supply only one of `before`, `after`, or `around`. An inaccessible history can be empty, so absence alone must not become a deletion claim. Guild search allows 1-25 results, offset through 9975 and content through 1024 characters. Its `202` response reports pending indexing with `retry_after`; zero still requires a delay. Results are nested message arrays. Short pages and changing totals do not prove complete coverage. [Official message contracts](https://docs.discord.com/developers/resources/message#get-channel-messages), [guild search](https://docs.discord.com/developers/resources/message#search-guild-messages).
- Rate-limit delays use seconds and can be fractional. Read `Retry-After`, JSON `retry_after` and `X-RateLimit-Reset-After`. Track buckets with the route's major channel or guild identity. A global response blocks the account's other routes too. The published 50-per-second allowance describes bots. It does not establish this user adapter's budget. [Official rate limits](https://docs.discord.com/developers/topics/rate-limits).
- Current-user guild listing allows 1-200 entries and defaults to 200. DCE chooses 100 with an `after` cursor. Its pinned implementation uses the user token as the Authorization value, validates identity with `/users/@me`, enumerates guild channels and active private channels, and uses `around` with an exact-ID check for individual messages. [Official guild pagination](https://docs.discord.com/developers/resources/user#get-current-user-guilds), [pinned DCE source](https://github.com/Tyrrrz/DiscordChatExporter/blob/c9f03750ff1df9baa21eb2f29174bb3ad855f1ad/DiscordChatExporter.Core/Discord/DiscordClient.cs).
- The observed private-channel list covers active conversations. Guild channel enumeration omits threads and may expose metadata without message access. The guild active-thread endpoint is documented as unavailable to user accounts. Keep thread coverage explicit. Relationship values distinguish friend `1`, blocked `2`, incoming `3`, outgoing `4` and implicit `5`; only `1` means friend. These remain unofficial user-API observations. [Userdoccers channels](https://docs.discord.food/resources/channel#list-private-channels), [relationship types](https://docs.discord.food/resources/relationships#relationship-type).
