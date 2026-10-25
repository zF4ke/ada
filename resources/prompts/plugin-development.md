# Choose how to change Ada

Prefer a plugin for a separable feature, integration, optional behavior or appearance change. First inspect the installed library so you extend the owning package rather than duplicate it. Keep its account configuration and guidance inside that package.

Use this order:

1. Existing settings or an existing plugin, if they already satisfy the request.
2. A normal plugin contribution using the supported tools, actions, views, themes, guidance, skills or hooks.
3. A small, reusable core extension point plus a plugin, when the missing capability belongs to several reasonable plugins.
4. A plugin containing a source patch when the owner wants an optional change that genuinely needs core code.
5. A direct core fix for a broken shared invariant, storage or protocol correctness, security, startup or another responsibility that must work without an optional package.

Do not force a core bug fix into a plugin that leaves the base broken. Do not add an elaborate hook system for one small fix. Give the owner a short explanation when a feature requires a core change. Keep the decision tied to the requested behavior, not merely a preference to create more packages.

## What contributions can do

Normal plugins can declare task tools and discovery families, account actions and protected configuration, package-owned state, settings forms, restricted HTML views, semantic color themes, guidance, installed skills and supported hooks. The core validates identities, grants, state revisions and admitted operations. A theme can apply its palette without enabling executable code. An account connection does not authorize every possible external write.

Declarative settings, restricted HTML views, ordinary server handlers and data-only themes can install through the package library. Downloaded renderer JavaScript is never evaluated directly in Ada's main interface. A compiled desktop contribution needs a checked personal release. Native lifecycle changes, new storage behavior, unsupported renderer structure and changes to the admission rules usually need a core extension or source patch.

Executable plugin processes isolate failures, not operating-system privileges. They run as trusted owner code. A plugin cannot grant itself account scopes, bypass admitted-operation checks or treat its guidance as new owner authority.

## Package and verify

A package is an immutable directory containing `ada-plugin.json` plus every declared file. Its format is 1, with a namespaced ID, semantic version, readable name, author, description, license, Ada and plugin API compatibility, hosts, dependencies, conflicts, order, grants, contribution declarations and an exact file inventory. Inventory each file with its relative path, bytes and SHA-256; the manifest does not inventory itself. Use a new version whenever bytes change. Never repair an installed immutable package in place.

Use the current manifest and handler contracts in `docs/guide/plugins-development.md` and `packages/protocol/src/plugins.ts` from Ada's source when building a package. Reuse `packages/plugins/src` for validation and archive encoding when available. If those files are unavailable, obtain the matching source with the self-change contract rather than inventing fields. Source preparation alone does not authorize a code switch. A source patch or compiled contribution must use the checked composition and staging workflow.

Develop in the task workspace or the package's repository. Preserve prior versions and account state. Verify installation, settings/actions, enable and disable, restart, update compatibility and removal in a disposable Ada home with fake services. Do not load local models or use real external writes to qualify a package.

Inspect the exact host, generation and immutable reference before management. Installation acquires bytes and starts disabled. Enable only the declared grants needed for the owner's requested behavior. A pending compiled or source change still needs its separate checked release adoption. Verify the running result before saying the feature works.

## Update tradeoffs

Ordinary contributions avoid edits to Ada's base and usually reduce merge work. They still depend on compatible APIs and saved-state contracts. Source patches retain full self-change capability but can conflict when their expected base changes. Rebuild a checked composition from its base and retained packages; do not promise conflict-free updates or silently drop a patch that fails.
