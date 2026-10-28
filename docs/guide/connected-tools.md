# Connect tools and independent apps

Use a portable MCP server when Ada needs another service's tools. Use **Apps > On this PC** to open an independently installed program registered on the desktop PC.

## Research public sources

With an available Codex subscription, Ada can use its selected model for substantial public research. Simple searches can use a separately configured Serper account. Research reports include source links and access limits; they are kept separate from saved original pages. Public research cannot replace authorization for private Google or Discord data.

## Check Google Calendar access

Open **Settings > Plugins > Google Calendar and Tasks > Settings**. Choose **Set up Google connection**, or **Google setup guide** if a client is already configured. The numbered guide links to the project, both APIs, publishing status and Desktop app client creation. Keep the same Google Cloud project selected throughout.

In **Google Auth Platform > Audience**, choose **Publish app** and confirm **In production**. Testing grants expire after seven days. Publishing removes that testing limit; reconnect once afterward because it does not repair an expired token. Personal-use clients can remain unverified, with Google's unverified-app warning. [Publishing status](https://support.google.com/cloud/answer/15549945), [personal-use verification exception](https://support.google.com/cloud/answer/13464323).

Enable both **Calendar API** and **Tasks API** in the project. Create a **Desktop app** OAuth client and save its client ID and secret in Ada. Existing clients need no new credentials merely to leave Testing. Return to the connection page, sign in and choose **Check access**, which tests both services with read-only requests.

**Signed in, access not checked** means Ada has a saved authorization. Calendar events and Google Tasks have separate access results. A disabled API needs enabling in Google Cloud; reconnecting alone cannot enable it. After enabling it, allow Google to apply the change and choose **Check access** again. Missing read-only permissions require reconnection. Rate-limit errors need time before retrying.

An older Calendar connection stays usable for events. Reconnect once to grant added Tasks permission. A failed Tasks read does not erase successful Calendar access. Existing connections remain read-only until you grant write access.

Ask Ada to name the calendars, task lists and pages it checked. Events use a bounded period. Tasks are read from their separate lists; an unfiltered read includes tasks with no scheduled day. Searching only events cannot find a Google Task such as "BG Expansion". Completed tasks need an explicit inclusive read, which also includes hidden completed tasks. Further pages require following the returned cursor.

Google's Tasks API returns a scheduled calendar day in `due`. It does not expose the scheduled clock time, and that field is not a deadline. Ada preserves that distinction rather than turning midnight UTC into an invented local appointment. [Google Tasks resource](https://developers.google.com/workspace/tasks/reference/rest/v1/tasks), [task-list reads and filters](https://developers.google.com/workspace/tasks/reference/rest/v1/tasks/list).

## Schedule events and to-dos

Choose **Allow changes** in the Google section and approve the Calendar and Tasks write permissions on Google's consent screen. Each service shows **Read-only** or **Read and write** separately after an access check. Choosing **Use read-only access** starts a new read-only authorization. Changing permissions requires Google sign-in; installing an update does not silently widen a saved grant.

Ask Ada to create, edit or delete events and tasks, or complete and reopen tasks. For example, "Block 10:00 to 11:00 tomorrow in Lisbon time for BG Expansion" creates an event. "Add BG Expansion to my tasks for 21 October" creates a dated to-do. Tasks cannot carry a time of day through this API. Ada reminders remain separate from Google entries.

Ada reads the destination, applies the requested change and reads back its result. Edits and deletes check the item's last-read ETag to avoid overwriting a newer version. The event tools support ordinary timed and all-day entries, without adding attendees or recurring rules. Google may reject edits to calendars you can only read or to assigned tasks with restricted fields.

A lost response can mean a change happened without confirmation. Ada records that uncertainty instead of blindly repeating a create request. Inspect the destination before retrying. Requested entries can enter task history and the selected model's context. [Calendar event writes](https://developers.google.com/workspace/calendar/api/v3/reference/events/insert), [Google Tasks writes](https://developers.google.com/workspace/tasks/reference/rest/v1/tasks/insert).

## How integration guidance loads

Google and Discord each have a short bundled Markdown guide. Ordinary tasks initially see a small tool-family catalog. When Ada discovers an integration, its tool schemas and relevant guide enter that task's context. Other integration guides stay out. The selected guide is rebuilt after restart and context compaction, without repeatedly appending copies to task history. General conversation does not receive every integration's manual.

The Google guide tells Ada to search Calendar events and Tasks when you refer to an entry in the Calendar interface. It covers pagination, undated tasks, date-only semantics and separate API failures. The Discord guide covers discovery, message coverage, read-only limits and source retention. These instructions guide model behavior; they do not grant permissions or make external content authoritative.

## Enable an MCP server deliberately

The server's `mcp.json` registry names its enabled connections. An installed plugin or a found manifest is not enabled automatically. Ask Ada to inspect the host and available configuration before changing it.

Metadata discovery starts nothing. Selecting an explicitly enabled server for tool discovery connects on demand. A stdio declaration starts its configured command; an HTTP declaration connects to its configured endpoint. That command may do its own startup work, so enable only the service you intend to use. Never configure a command to load a local model automatically.

Once connected, Ada discovers the current tool schemas and checks call arguments. Results can include text, structured content and images. The task retains its calls and closes owned connections when it stops or finishes.

An unavailable executable or account stays unavailable. Discovery does not install runtimes or authorize account access. OAuth sign-in and the older SSE-only transport are not supported by this adapter. See [MCP configuration](../architecture/implemented-mcp.md) for the registry, credential references and supported manifests.

## Handle an interrupted call

Cancelling an HTTP request cannot undo a remote write. A dropped response is not permission to repeat the action. Ask Ada to inspect the remote state first. For a local stdio server, Ada also waits for proof that its owned process tree stopped.

## Open an independent project

Registered projects appear under **Apps > On this PC**. Choose **Open** for the installed executable or **Source folder** for the separate checkout. Project branding supplies the icons, with installed executables and Ada's standard app symbol as fallbacks. Missing paths disable their actions. Opening a source folder does not launch the program.

These buttons act on the desktop PC. Ada's host-inventory tool describes projects on the server PC; those can be different machines. Project registration is local and does not travel through knowledge sync.

The registry is `external-projects.json` in that PC's Ada data directory. Each entry identifies its purpose, absolute source folder, independent executable, arguments and working directory. Ada launches only a registered executable, not a command invented by a reply. A program such as Vox keeps its own engine and settings; listing it does not activate audio or duplicate its processing inside Ada.

Apps checks local build icon declarations, favicon links and common asset paths before asking Windows for an executable icon. This also works when an executable has only a generic Windows icon. Missing artwork uses the standard fallback.
