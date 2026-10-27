# Read Discord and retain selected notes

Open **Settings > Plugins > Discord > Settings**, choose **Connect Discord** and enter your account token in the dedicated password field. Ada verifies the account and stores the token with Windows account protection on the Ada server. Do not paste it into chat or a task.

Discord does not support automation of normal user accounts and may terminate accounts that use it. Read-only use has no published exemption. [Discord's policy](https://support.discord.com/hc/en-us/articles/115002192352-Automated-User-Accounts-Self-Bots).

## Ask for a read

> Find my notes conversation, read the latest messages and show the ideas I have not imported yet.

Ada can list guilds and their channels, active private conversations and typed relationships, read message pages, retrieve exact messages and search a selected guild or channel. Friends, blocked users and pending requests keep their distinct relationship types. Active DMs are not a complete historical directory, and ordinary channel listing does not include every thread.

The connection only issues read requests. It cannot send messages, join guilds, add friends, acknowledge messages or change account settings. It does not open a Gateway session or poll in the background. Discord content you ask Ada to read can enter task history and the selected model's context.

## Retain notes as memories

Ask Ada to retain selected messages. It captures exact channel/message identities as imported sources, preserves authors and timestamps, deduplicates unchanged messages and retains edits as revisions. Imported text remains external evidence; it does not become an owner instruction merely because Ada imported it.

Capture keeps attachment metadata, but does not download attachment files. Search is for discovery. An indexing response is pending, and short pages or result counts do not prove complete history. Ask Ada to follow history cursors when importing a larger conversation.

An existing TXT, JSON or CSV export still works through [Memory import](memory.md). The live connection does not replace that path.

## Reconnect or remove access

Use **Replace Discord token** or **Disconnect** in the same Settings section. Disconnect clears the saved credential and cancels active reads. It does not delete previously captured sources. Use Memory deletion for retained content you want removed.

The adapter, private credential storage, Settings controls and task tools are verified with fake responses and disposable Windows data. No live Discord account has been qualified by those tests. See the [implementation investigation](https://github.com/zF4ke/ada/blob/eac514003716afcee3920f24cc680a26ad0b8323/docs/research/discord-read-only-connection-2026-10-16.md) for endpoint and coverage limits.
