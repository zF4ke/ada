# Add plugins and keep your changes

Open **Settings > Plugins** to install, inspect, enable or remove Ada packages. A package can add tools, account connections, views, colors or changes to Ada's own source. Google Calendar and Tasks and Discord are included plugins.

On a server-only installation, open **Ada Server** and choose **Plugins** or **Connections** in its navigation.

## Choose where it runs

The **Server** tab manages packages on the server your client is connected to. Its account connections and tools run there. **This PC** manages local desktop packages and appearance. Local themes and views work without a local server. A client-only installation does not install or update a remote server.

An installed package can remain disabled. Disabling its connection tools keeps saved credentials and previously imported memories. **Disconnect** inside that connection removes its account access. Uninstalling a package does not erase imported sources.

## Install and inspect

Choose **Install**, then a local folder, an `.ada-plugin` package or a Git repository. A folder contains `ada-plugin.json` and its declared files. A Git branch or tag resolves to an exact commit when you install or update it. Ada keeps the installed version until you request another update.

**Browse** reads a catalog URL without running its packages. Installing from a catalog verifies the declared artifact digest and size. Review **Details** for the source, exact version, package digest, dependencies and access before enabling it. An ordinary package installation leaves it disabled.

Executable plugins run with your Windows account's access. Their separate processes contain crashes and give Ada an owned process to stop. They are not an operating-system sandbox. Managed grants restrict Ada's credential, network, state and import APIs, but cannot make arbitrary trusted Node or patched Ada code harmless. Install code you trust.

The library shows acquisition, checks and build progress. A transfer with a known total shows actual bytes. Other work uses a pending bar. Interrupted jobs retain their results and inputs, and never silently replay an account action. **Dismiss** hides a failed job's notice without deleting its history.

## Enable tools, views and themes

Enable a package with its switch. Review the requested managed access when Ada opens **Details**. Ordinary server tools can change without restarting the whole application. Compiled desktop contributions or source patches require a checked personal release. The working version stays active during preparation.

Enabled account integrations appear in **Settings > Connections**. Configure and connect them there. Plugin installation does not grant additional Google permissions or authorize an external action. Ada discovers tool descriptions first and loads the relevant package guidance when a task needs those tools.

If other enabled packages depend on one you disable or uninstall, Ada lists them and offers one combined change. Uninstalling a source patch finishes when its checked release is applied. Cancelling preparation keeps the package installed; restoring the previous release restores its library visibility too.

Plugin views can appear in Connections or Apps. Data-driven forms and isolated HTML views can load without rebuilding the client. Compiled views use the exact package version included in that client. A version mismatch requires a build rather than loading unverified replacement code into the renderer.

For appearance, choose **This PC > Themes**, open a package and choose **Apply theme**. **Use Ada default** restores the normal palette. Palette themes update the local windows together, including the navigation rail. A disabled or unavailable theme falls back to Ada's appearance and retains your choice for reconnection. Changes to layout, typography or other application behavior can use compiled contributions or source patches.

## Preserve customizations during updates

Plugins retain exact versions and source outside the installed app directory. Source patches also retain their expected input bytes and checks. They can change Ada beyond its supported contribution APIs, so self-change remains available.

If an installer needs to combine your changes with its newer source, choose **Review update > Keep my plugins and changes > Prepare compatible update**. Setup rebuilds from the incoming source and retained package inputs, then runs checks. It uses no model credits and leaves the installed Ada running during preparation.

Choose **Review prepared update** only after preparation succeeds. That opens Setup for the exact checked package. Applying it restarts the affected local components. If source patches conflict, the retained base, current and proposed inputs stay available. **Repair with Ada** opens a separate model-assisted workspace for those decisions and may incur provider costs.

You can instead choose **Use this installer's version**. Setup deactivates incompatible local changes and retains the previous source and release for recovery. Your notes, tasks and settings remain. A failed switch restores the previous application and plugin selections together without restoring an old database over newer facts.

Plugins can declare the saved-state schemas they understand. An update or rollback that cannot read the retained state is refused before the code switch. Ada preserves that state and explains which package and slot need a compatible version. It never silently resets newer state to make older code start.

Knowledge sync does not install executable plugins on another PC. A complete home transfer includes retained plugin inputs and state, with credentials that need reconnection on the replacement PC. See [Move a server](moving-server.md).

For package authors and source changes, read [Plugin development](plugins-development.md). Source repository choices remain in [Personal source and updates](personal-source.md).
