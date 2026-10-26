# Add plugins and keep your changes

Open **Settings > Plugins** to install, inspect, enable or remove Ada packages. A package can add tools, account connections, views, colors or changes to Ada's own source. Google Calendar and Tasks and Discord are included plugins.

On a server-only installation, open **Ada Server > Plugins**.

The [plugin library repository](https://github.com/zF4ke/ada-plugins) contains themes, Google Calendar and Tasks, Discord and a working example. **Browse** starts with its catalog URL. You can replace that URL with another HTTPS catalog.

## Plugin or core change?

Use a plugin for an optional feature, integration, view or appearance. Normal contributions can install independently and reduce edits to Ada's base. Account settings and guidance stay with the plugin. Restricted HTML views and data-only themes can install at runtime; compiled desktop UI needs a checked build.

Core correctness, storage, startup and admission rules may need a direct source fix. A reusable missing capability can justify a small core extension point plus a plugin. Optional changes beyond the contribution APIs can use a plugin's source patch. These preserve full self-change, but their expected base can still conflict during updates. Plugins reduce ordinary merge work; they do not make arbitrary patches conflict-free.

Ada's owner tasks can request the development guide through `inspect_ada_plugins` with `development: true`. The full guide loads for development work rather than every conversation. See [Develop Ada plugins](plugins-development.md) for the contracts.

## Choose where it runs

The **Runs in** filter shows **All plugins**, **Ada server** or **Desktop app**. Each package row names its location. Server connections and tools run on the server your client is connected to. Desktop packages and appearance belong to this PC. Local themes and views work without a local server. A client-only installation does not install or update a remote server.

The library shows one entry per plugin. Its location and any pending replacement stay together. Superseded installed versions are removed after replacement succeeds. Active and unfinished startup inputs remain available until the transition finishes, then cleanup resumes automatically. Published package archives stay in GitHub.

An installed package can remain disabled. Disabling its connection tools keeps saved credentials and previously imported memories. **Disconnect** inside that connection removes its account access. Uninstalling a package does not erase imported sources.

## Install and inspect

Choose **Install**, then a local folder, an `.ada-plugin` package or a Git repository. A folder contains `ada-plugin.json` and its declared files. A Git branch or tag resolves to an exact commit when you install or update it. Ada keeps the installed version until you request another update.

**Browse** reads a catalog URL without running its packages. Installing from a catalog verifies the declared artifact digest and size. Open a package's **Overview** for its source, version, digest and dependencies, or **Access** for permissions. The author is declared attribution, not a verified publisher. An ordinary package installation leaves its executable features disabled.

Executable plugins run with your Windows account's access. Their separate processes contain crashes and give Ada an owned process to stop. They are not an operating-system sandbox. Managed grants restrict Ada's credential, network, state and import APIs, but cannot make arbitrary trusted Node or patched Ada code harmless. Install code you trust.

The status line keeps its place while acquisition, checks or builds run. Choose **Details** there for progress, actual transfer bytes when known, and controls for each operation. Interrupted jobs retain their results and inputs, and never silently replay an account action. **Dismiss** hides a failed job's notice without deleting its history.

## Enable tools, views and themes

Enable executable features with a package's switch. Review requested permissions in **Access**. Ordinary server tools can change without restarting the whole application. Compiled desktop contributions or source patches require a checked personal release. The working version stays active during preparation. Ordinary contribution updates run focused compatibility checks. Changes to Ada source or source patches retain the full regression checks.

Open an enabled plugin's **Settings** to connect its account and configure it. Google and Discord configuration belong to their plugins. Model-provider accounts remain under **Settings > AI providers**. Plugin installation does not grant additional Google permissions or authorize an external action. Ada discovers tool descriptions first and loads the relevant package guidance when a task needs those tools.

If other enabled packages depend on one you disable or uninstall, Ada lists them and offers one combined change. Uninstalling a source patch finishes when its checked release is applied. Cancelling preparation keeps the package installed; restoring the previous release restores its library visibility too.

Plugin views can appear in the plugin's Settings or in Apps. Data-driven forms and isolated HTML views can load without rebuilding the client. Compiled views use the exact package version included in that client. A version mismatch requires a build rather than loading unverified replacement code into the renderer.

For appearance, choose **Themes** and **Runs in > Desktop app**, then **Use theme** beside a palette. **Current** identifies the acknowledged choice. **Use Ada default** restores the normal palette. Colors update local windows together, including the navigation rail. Choosing a palette reads validated color data and does not enable executable features or change grants. Disabling a mixed package's code keeps its colors. Uninstalling or losing its palette falls back to Ada's appearance and retains your preference for recovery. Layout, typography and other behavior can change through compiled contributions or source patches.

**GitHub Dark** adapts [GitHub Dark Default for VS Code](https://github.com/primer/github-vscode-theme), with slate surfaces, blue accents and green primary actions. Its package includes the upstream MIT license.

## Preserve customizations during updates

**Recovery > Updates** checks catalog and bundled packages for newer versions. Choose **Download and review** to inspect access before applying one. Disabled packages stay disabled. [Update controls and supported sources](recovery.md#check-for-updates).

Plugins retain exact versions and source outside the installed app directory. Source patches also retain their expected input bytes and checks. They can change Ada beyond its supported contribution APIs, so self-change remains available.

If an installer needs to combine your changes with its newer source, choose **Review update > Keep my plugins and changes > Prepare compatible update**. Setup rebuilds from the incoming source and retained package inputs, then runs checks. It uses no model credits and leaves the installed Ada running during preparation.

Choose **Review prepared update** only after preparation succeeds. That opens Setup for the exact checked package. Applying it restarts the affected local components. If source patches conflict, the retained base, current and proposed inputs stay available. **Repair with Ada** opens a separate model-assisted workspace for those decisions and may incur provider costs.

You can instead choose **Use this installer's version**. Setup deactivates incompatible local changes and retains the previous source and release for recovery. Your notes, tasks and settings remain. A failed switch restores the previous application and plugin selections together without restoring an old database over newer facts.

Plugins can declare the saved-state schemas they understand. An update or rollback that cannot read the retained state is refused before the code switch. Ada preserves that state and explains which package and slot need a compatible version. It never silently resets newer state to make older code start.

Knowledge sync does not install executable plugins on another PC. A complete home transfer includes retained plugin inputs and state, with credentials that need reconnection on the replacement PC. See [Move a server](moving-server.md).

For package authors and source changes, read [Plugin development](plugins-development.md). Source repository choices remain in [Personal source and updates](personal-source.md).
