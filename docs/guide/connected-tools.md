# Connect tools and independent apps

Use a portable MCP server when Ada needs another service's tools. Use **Apps > On this PC** to open an independently installed program registered on the desktop PC.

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
