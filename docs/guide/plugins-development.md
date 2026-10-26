# Develop Ada plugins

An Ada plugin is an immutable folder with `ada-plugin.json` and a complete SHA-256 file inventory. It can contribute tools, account actions, Settings, views, palettes, guidance, skills, hooks and source patches. Use a sandbox HTML view for a UI that can install at runtime. A compiled React view or a source patch requires a checked Ada build.

This guide covers package and host contracts. For Ada's development environment, use [Develop Ada](development.md). The shared types are in [plugins.ts](../../packages/protocol/src/plugins.ts), and the design decisions are in [ADR 0007](../adr/0007-plugins-and-source-patch-compositions.md).

Executable plugins run with the owner's Windows account authority. The worker owns process lifetime and cancellation. It is not an OS sandbox. The HTML view has a separate, restricted document host.

## Build independent integration source

Discord and Google Calendar are maintained in [ada-plugins/src](https://github.com/zF4ke/ada-plugins/tree/main/src). Their clients, types, settings, guidance and artwork belong to those packages. Ada bundles sealed package copies under `resources/bundled-plugins`; its host does not register integrations by ID.

The source SDK is in `packages/plugin-sdk`. It is not a published npm package. A package source folder contains `ada-plugin.template.json`, `build.json`, and its own files. Compile it into a fresh folder with:

```powershell
node scripts/compile-plugin-source.mjs C:/path/to/package-source C:/path/to/output
```

`build.json` names source entry points, such as `{ "format": 1, "server": "server/module.ts", "desktop": "desktop/index.tsx" }`. The compiler bundles JavaScript dependencies, retains package source, inventories output and validates the manifest. Use `@ada/plugin-sdk/server` for handler types and invocation helpers, `@ada/plugin-sdk/ui` for shared controls and external links, and `@ada/plugin-sdk/security` only for explicit legacy local-storage compatibility. Normal account access uses the credential broker.

`hosts` names installation destinations. `entries.server` is the Node worker module on a declared host; `entries.desktop` is compiled client UI for that package. A server-only integration can supply client settings without a second installed desktop copy. Neither entry grants another destination or permission.

## Build the counter example

From a checkout with Ada's dependencies installed, run:

```powershell
node docs/examples/plugins/counter/build.mjs
```

The script validates the manifest, inventories exact bytes and creates:

```text
artifacts/plugin-examples/counter/
  ada-plugin.json
  server.mjs
  view.html
artifacts/plugin-examples/counter.ada-plugin
```

Install the folder or archive in an isolated Ada home, then enable `example.counter` with `state.read` and `state.write`. Its sandbox Settings view increments a local counter. Its task tool only reads that counter. It makes no network requests and loads no model.

The [example files](../examples/plugins/counter) include the package template, module, view and build script. The template's empty `files` list is build input. Install the generated package, which has the completed inventory.

## Package identity and inventory

The package identity is `{ id, version, digest }`. The digest is SHA-256 of the canonical manifest JSON, using [canonical](../../packages/plugins/src/identity.ts). The manifest in turn records every package file's path, byte count and SHA-256. `ada-plugin.json` does not inventory itself.

Changing any package byte changes its identity. Publish a new semantic version when bytes change. The store rejects the same ID and version with different bytes. A branch name or catalog version selects an acquisition target; a running binding always records the resolved immutable digest.

| Manifest field | Contract |
| --- | --- |
| `format` | `1` |
| `id` | Namespaced lowercase ID, such as `example.counter`. Each component starts with a letter. |
| `version` | Exact semantic version |
| `name`, `description`, `license` | Package metadata |
| `author` | Optional readable attribution, at most 200 characters. Older packages can omit it. This is not publisher verification. |
| `engines.ada`, `engines.pluginApi` | Semantic version ranges. Plugin API v1 is checked as `1.0.0`. |
| `hosts` | `server`, `desktop`, or both |
| `entries.server` | Inventoried `.mjs`, `.cjs` or `.js` module for executable contributions |
| `entries.desktop` | Inventoried compiled desktop module |
| `entries.desktopStyles` | Inventoried CSS paths for the compiled desktop module |
| `dependencies` | Required enabled package IDs and version ranges |
| `conflicts`, `after` | Conflicting IDs and optional preceding package IDs |
| `grants` | Broker capabilities the package can request |
| `state` | Per-slot schema identities, JSON schemas and explicit compatible saved identities |
| `files` | Every package file except the manifest |
| `contributes` | Declared contributions, described below |

Paths use `/`, stay inside the package and cannot contain `..`, absolute paths, device names, links or case collisions. Contributions must refer to inventoried files. Unknown manifest fields fail validation.

The current limits are 4,096 files, 32,000,000 bytes per file, 128,000,000 package bytes and 1,000,000 manifest bytes. See [manifest.ts](../../packages/plugins/src/manifest.ts) for the validator and exact limits.

The source package helpers live in `packages/plugins/src`. The source SDK is available through the aliases above; it is not published as an installable npm package. External packages can use ordinary JavaScript modules and JSON. TypeScript authors can reference the protocol types while developing in a checkout.

### Distribution

Acquisition supports a local folder, a local `.ada-plugin` archive, a Git repository and an HTTPS catalog. A Git ref resolves to a recorded commit; an optional package subdirectory must contain exactly the declared package files. Git packages do not run install scripts.

A `.ada-plugin` file is bounded JSON containing `{ format: 1, manifest, files: [{ path, base64 }] }`. Use [encodeArchive](../../packages/plugins/src/archive.ts) rather than inventing an archive layout. Every decoded byte must match the manifest inventory.

A catalog contains `format: 1`, an `id` and `packages`. Each entry records `id`, `version`, `name`, `description`, `url`, `sha256` and `bytes` for an archive. The archive digest and package identity are separate checks. Acquisition retains a receipt with the resolved origin and immutable reference.

Installing acquires bytes. Enabling selects an exact reference and grants. Updates preserve existing grants; a package cannot grant itself a newly declared capability.

## Executable module contract

`entries.server` exports one default `PluginModule`:

```js
export default {
  async activate(context) {},
  async deactivate(context) {},
  handlers: {
    async read(arguments_, context) {
      const state = await context.broker('state.read', { slot: 'settings' });
      return { outcome: 'succeeded', released: true, value: state };
    }
  }
};
```

`activate` and `deactivate` are optional. Handler names must match their manifest declarations. Tool and owner-action handlers return `PluginExecution` with `outcome`, `released` and `value`. Valid outcomes are `succeeded`, `failed`, `cancelled` and `uncertain`. A contribution's output schema validates the successful `value`.

Do not report a write as successful merely because a request was sent. If the destination may have changed and its result is unknown, return `uncertain`. Respect `context.signal` and finish owned work before claiming `released: true`.

The worker context exposes `signal` and `broker(method, input)`. Task calls also receive `taskId` and `attemptId`. Protocol frames use stdout, so executable entries must keep diagnostics off stdout. Avoid secrets in diagnostics and returned values. Broker-known credential fields are redacted, but that does not make arbitrary logging safe.

The host verifies the immutable package, generation, grants and compatible release before dispatch. A pending removal, upgrade or grant change revokes old dispatch before cleanup. The host never substitutes a new package handler for an admitted old call.

### Tools and resources

Each `contributes.tools` entry declares its local `id`, description, JSON input schema, family, grants, resources, handler, standalone eligibility, effect, retry policy and progress label. Optional fields include output schema, aliases, guidance IDs, a preparation handler and a recovery handler.

The model-facing name is generated by `toolName(packageId, id)`. A declared alias must be unique and cannot claim a reserved host tool name. Tool discovery and guidance use the current selected package metadata. Package instructions remain guidance and do not become owner authorization or memory evidence.

Resources are `{ key, mode: 'read' | 'write' }`. A preparation handler receives the original arguments and returns `{ resources: [...] }`; the host adds those to the static resources. Preparation cannot contact an external service or create new effects. Use it to identify concrete locks and workspace targets.

Choose `effect: 'read'`, `'write'` or `'import'`, and `retry: 'safe'` or `'inspect-before-retry'`. A recovery handler reconciles an interrupted call using its original exact binding. Recovery permits bounded reads and cannot issue a new external write. Without confirmed process cleanup, conflicting work stays blocked.

### Owner actions and Settings

`contributes.actions` are explicit owner operations. Declare `input`, `handler`, `grants`, `effect` and, where applicable, `purpose` as `state`, `configure`, `connect`, `disconnect` or `external`. Account-action effects use `read`, `write` or `credential`.

Read actions can refresh automatically. Writes use a command UUID and a retained receipt; a repeated command does not silently repeat an uncertain effect. A state revision can accompany a view action. The broker rejects writes against a stale revision.

Declarative `contributes.settings` uses a read-only `stateAction`, typed fields and declared action buttons. Field types are `text`, `secret`, `boolean`, `number` and `select`. Optional confirmation text belongs on the action. The host clears submitted secret drafts.

The `cleanup` exception is limited to an explicit `purpose: 'disconnect'` credential action. Revoked code cannot use cleanup to read state, access a service or erase credentials during a lifecycle hook.

## Broker contracts

Declare capabilities at package level and on each contribution that uses them. A declaration alone grants nothing. The active selection and admitted contribution must both allow a call.

| Method | Input and result |
| --- | --- |
| `state.read` | `{ slot }` returns `{ revision, schemaId?, value }`, initially `{ revision: 0, value: null }`. |
| `state.write` | `{ slot, expectedRevision, value }` returns the incremented revision, declared schema identity and saved value. State values are bounded to 1,000,000 bytes. |
| `credential.read` | `{ slot }` returns `{ revision, disconnected, value? }`. The slot must be declared in `credentials`. |
| `credential.write` | `{ slot, expectedRevision, value }` protects and saves credentials. It returns revision and connection state. |
| `credential.disconnect` | `{ slot, expectedRevision? }` writes a disconnect tombstone. |
| `network.fetch` | Bounded HTTPS request at an exact declared origin. It returns `{ status, headers, body, encoding }`. |
| `import.retain` | Admitted task-only evidence and workspace operations through the import broker. |

The capability names are `state.read`, `state.write`, `credential.read`, `credential.write`, `network.read`, `network.write` and `knowledge.import`. Disconnect requires `credential.write`. A read request uses `network.read`; other supported HTTP methods use `network.write`.

### State compatibility across versions

Declare every used slot in the manifest's `state` array. Each slot has a stable `schemaId` and a synchronous JSON `schema`. For example:

```json
"state": [{
  "slot": "counter",
  "schemaId": "example.counter:counter/2",
  "schema": { "type": "object", "properties": { "count": { "type": "integer" }, "label": { "type": "string" } }, "required": ["count", "label"], "additionalProperties": false },
  "compatible": [{
    "schemaId": "example.counter:counter/1",
    "schema": { "type": "object", "properties": { "count": { "type": "integer" } }, "required": ["count"], "additionalProperties": false }
  }]
}]
```

This version can read either saved identity after validating its value against that identity's schema. Its handler must handle both shapes. Writes always validate against the current schema and store its identity. Reading an empty slot still returns revision zero and `null`; initialize it with a valid current value and an expected revision of zero.

Compatibility is directional. The declaration above permits an update to read version 1 state. It does not permit old version 1 code to read version 2 state. An incompatible rollback stops before selecting old code and preserves the newer state. Ada checks retained slots before activation, selection changes, Setup and release recovery, and checks again at broker access. It never replaces state with an older snapshot.

Keep the same schema identity while the saved contract stays the same. For a changed contract, use a new identity and declare each supported older identity with its schema. Values must pass validation even when an identity is accepted. Removed slots still require compatibility declarations while retained values exist. There is no automatic state migration API in v1. Publish compatible code or leave the working release selected.

Packages without `state` declarations use the reserved legacy identity `ada:legacy`. They can read existing untagged legacy state, but cannot read state tagged with a declared identity. To adopt legacy values, add an explicit `compatible` entry with `schemaId: "ada:legacy"` and a schema describing the actual legacy shape. Once `state` is declared, undeclared slots are refused. Do not use the legacy identity for a new slot's current schema.

### Network access and credentials

Declare exact HTTPS `network.origins`. Redirects are not followed. The package must issue a separate request to another declared origin. Cookies are omitted, and caller headers cannot set `Host`, `Connection`, `Content-Length` or `Cookie`.

`network.fetch` accepts `url`, optional `method`, string headers, a string `body`, `maximumBytes`, `timeoutMs` and `encoding: 'base64'` or `'utf8'`. Defaults are GET, 2,000,000 response bytes and 30 seconds. Maximums are 3,000,000 response bytes, 1,000,000 request-body bytes and 120 seconds. A non-success HTTP status is a returned response; the handler must interpret it.

Read and credential contributions may POST only to exact declared `network.credentialEndpoints`. State actions cannot write externally. This exception supports token exchange without turning a state read into a general write capability.

Credential declarations name slots and optional `secretFields`, such as `tokens.access_token`, for redaction. The server host can declare legacy credential filenames for one-time migration. The desktop namespace does not import server account files. A disconnect tombstone prevents a retained legacy token from reconnecting itself.

Mark private action and tool input fields with `writeOnly: true` in that contribution's JSON schema, for example `clientSecret: { type: 'string', writeOnly: true }`. The host and worker remember those values for error and result redaction, including nested properties, array items, local schema references and composed schemas. Inputs that exceed the supported schema traversal budget fail before the handler runs. Stored credential `secretFields` apply only to stored credential values. A public action field named `access` can therefore select a permission without being mistaken for an access token.

Broker state and owner-action receipts use the home's protected file storage. Credential payloads use Windows DPAPI. Home transfer retains package/state/receipt data and strips machine-bound credential payloads in both namespaces, leaving reconnect markers. See [data protection](data-protection.md) for the storage model.

### Imported evidence

`import.retain` is available only to an admitted task attempt with `knowledge.import`. A manifest can declare `importNamespaces`; otherwise the namespace prefix is `<package-id>/`.

The implemented actions include `resource`, `stat`, `file-begin`, `file-write`, `file-finish`, `file-abort`, `asset-retain`, `asset-read`, `asset-close`, `source-identity` and `source-capture`. Their input validation is in [plugin-imports.ts](../../apps/server/src/work/plugin-imports.ts). Inspect that contract before adding an importer.

Preserve originals and stable external identities. A source capture is retained as imported material and does not gain owner authority. Preparation can identify resources and inspect workspace file metadata, but cannot capture new evidence.

## HTML view messages

A sandbox view declares `kind: 'sandbox'`, an inventoried HTML path, its allowed action IDs and an optional `settings` or `navigation` slot. Bundle script and CSS into the HTML. The document host blocks network access, subframes, forms and remote assets. Data images and fonts are permitted. The iframe has `sandbox="allow-scripts"` and no Node or Ada API token.

The host uses an opaque origin, so messages use `postMessage(..., '*')`. Validate `event.source === parent` in the view. The parent validates the exact frame, package ID, digest, view ID and generation.

| Direction | Message |
| --- | --- |
| Host to view | `{ type: 'ada:plugin-init', protocol: 1, package, viewId, generation }` |
| View to host | `{ type: 'ada:plugin-ready', protocol: 1, packageId, digest, viewId }` |
| Host to view | `{ type: 'ada:plugin-state', protocol: 1, package, viewId, generation, actions, theme, busy }` |
| View to host | `{ type: 'ada:plugin-action', protocol: 1, packageId, digest, viewId, generation, id, action, arguments, expectedStateRevision? }` |
| Host to view | `{ type: 'ada:plugin-receipt', protocol: 1, viewId, id, value? , error? }` |
| View to host | `{ type: 'ada:plugin-resize', protocol: 1, packageId, digest, viewId, height }` |

`id` is a UUID for one action. Preserve it to correlate the receipt. The receipt's `value` is the successful execution value; `error` means the view must refresh or report failure. Do not interpret a timeout or uncertain result as permission to repeat a write.

Action messages must be JSON objects no larger than 64,000 bytes. The action must appear in both the view and package declarations. Only one action runs in the view at a time. Writes require current browser user activation. A page that does not send ready within 10 seconds gets a retryable opening error. Resize is bounded to 120 through 900 CSS pixels.

The `theme` object contains a small set of inherited font, color, surface, border and radius variables. Apply them to the document's own elements. The counter sample implements this handshake and revision handling.

## Compiled desktop views and CSS

A compiled view declares `kind: 'compiled'`. In API v1 its `path` must equal `entries.desktop`. The module default export is a React component receiving:

```ts
type Props = {
  binding: PluginBinding;
  viewId?: string;
  action(id: string, args?: Record<string, unknown>, expectedStateRevision?: number): Promise<unknown>;
};
```

One module can serve several declared views by switching on `viewId`. Use `action` for declared owner actions. It resolves to the successful value and rejects failed, uncertain or unreleased execution.

The desktop registry lazily imports exact inventoried module bytes. Its entries are keyed by ID, version and digest. A separately installed compiled module cannot run until a build contains that exact reference. Both component metadata files record `availableCompiledRefs`.

Declare compiled CSS in `entries.desktopStyles`. The build reads the exact inventoried text and enforces a cumulative 4 MiB limit. The host mounts Blob stylesheets in the `ada-plugin` cascade layer and removes them on unmount or disable. Ada's unlayered shared controls take priority over an older bundled copy. It does not eagerly load disabled third-party CSS. Relative external assets are not a network escape; bundle assets into the module/CSS or use declared package artwork.

`view.brand.icon` is an inventoried package asset path, not a provider name. Optional brand colors use six-digit hex. First-party package sources keep their own assets and notices. The stock compiler copies them into the ordinary inventory.

### Palettes

Palette packages need no executable entry. `contributes.themes` declares an ID, name, appearance and allowed color tokens. Runtime palette validation accepts only the [listed palette tokens](../../packages/protocol/src/theme.ts) and hex color values. It rejects artwork and structural CSS. Use a view or source patch for layout and artwork changes.

Palettes belong to `desktop-plugins`, even when the desktop connects to a remote server. Their local selection is stored in `desktop/theme.json` and broadcasts to the client's windows. Choosing validated palette data does not activate executable contributions, change grants or alter the code composition. Disabling unrelated code keeps the palette. Removing or losing the exact installed palette restores the host appearance while retaining the preference for recovery.

## Hooks, guidance and skills

Guidance declares an inventoried Markdown path and the local tool IDs it describes. Tools can reference guidance IDs. Skill contributions declare their own inventoried path and description. They enter Ada's existing discovery and instruction-loading paths.

Hooks use `activate`, `deactivate`, `task-start` or `task-stop`. Lifecycle hooks name module handlers. Task hooks are bounded read-only notifications and may return `{ guidance?: string }`; they cannot create evidence or perform effects. Their returned text remains package guidance. The task-notification budget is 15 seconds, with individual calls bounded to 5 seconds and total returned guidance bounded to 32,000 characters.

## Source patches and composition

Source patches can change core, renderer, build and installer code. Their validation checks identity and composition rather than limiting them to an extension directory.

Each `contributes.patches` entry declares an ID, inventoried patch file, exact input SHA-256 values and output SHA-256 values. `null` identifies an absent file. The default kind is `diff`, using a Git binary-capable full-index diff. An `overlay` replaces one declared path with the inventoried file bytes and must have one matching input/output path.

Create a diff with:

```powershell
git diff --binary --full-index --no-ext-diff --output=source.patch HEAD
```

Generate its manifest input/output hashes from raw bytes at the preceding and resulting trees. Stage added files before producing a diff when necessary. Rename, deletion and binary changes still need every affected path declared. Paths cannot reach Git administration, escape the candidate or introduce links or submodules.

Package dependencies and `after` establish ordering. A patch's `after` can identify a preceding local patch or `package-id:patch-id`. Two overlays for the same path require exact intermediate identity and explicit `integrates: ['package-id:patch-id']`. Unordered overlapping replacements fail.

Every rebuild starts from the exact upstream assembly commit. The running release is retained separately as the evaluation baseline. Disabling a source package rebuilds upstream plus the remaining selected patches; it does not reverse a patch against an arbitrary edited tree.

Incompatible inputs leave the working code selected and save base/current/proposed evidence under `plugin-compositions/repairs`. Repair by publishing another immutable package version and evaluating the new composition. Keep the retained full source when the old change cannot be represented safely. The existing source-merge path remains available.

### Seals and compiled-only inputs

`BuildComposition` records upstream commit/source hash, exact package references, order, applied patches, dependency-lock digest, generated-source digest, API/client/server contracts and its own digest. The server, desktop and client plugin-host metadata carry the same composition. `resources/plugin-selection.json` binds an evaluated artifact to a pending namespace, generation, exact desired references and grants.

`BuildComposition.compiledInputs` has a separate role. These exact package bytes preserve the existing client registry, including a remote client with no local server selection. They are copied into locked build inputs with `role: 'compiled-only'`. Their source patches never run, even when a package mixes UI and patches. Their `enabledByDefault` value never enables server code on a new home. Inventory role must match the sealed composition.

A selected source package and a retained compiled input cannot require different versions of the same ID. New explicit selections can replace the old compiled registry reference. The build does not load an older UI under a newer reference.

Ordinary evaluated self-changes also become immutable source packages. Ada independently reconstructs selected source and captures only the remaining source difference. Edits to package-owned first-party handlers or UI compile into a new local package version. The remaining core/renderer edits form a patch with provenance. An independent assembly must reproduce the draft before its candidate evaluation starts.

Legacy source differences are captured once against the old upstream and current selected patches. Byte-equivalent changes already represented upstream produce no extra patch. Upgrading to a proposed upstream then applies those retained patches to the proposed base, without treating incoming upstream changes as reversions.

## Selection and adoption

`RuntimePluginSelection` binds a monotonic generation, compatible release digest, composition digest and exact package/grant selections. A pending record describes preparing, ready or blocked work. Package bytes remain immutable while selections change through compare-and-swap.

Runtime-only selection can activate against the existing compatible release. A compiled/source change builds and checks a candidate first. Both server and desktop UI jobs return ready descriptors for explicit Setup review on the relevant PC. Native task management tools stage ready descriptors and use a separate task-fenced `request_engine_change` to deploy. They never stop the runtime from inside their admitted management operation.

Candidate runtime/plugin/task dispatch stays suspended through readiness verification and selection commit. The handoff journal ties code pointers to both package namespaces. Failed or interrupted startup restores coherent previous code and selections, keeping newer owner facts. A stale generation or unconfirmed process cleanup stops recovery instead of overwriting another owner change.

## Update, offline preparation and storage

Setup's deterministic preparation uses the incoming verified source/build kit, retained current source and exact package bytes. It keeps the working release running while assembling, type checking, building, testing and sealing a candidate. It uses cached dependencies or npm's offline cache, with install scripts disabled for that cache attempt. Composition packaging does not download missing tools.

Missing source history, tool archives, dependencies or incompatible patches fail before shutdown. A ready result names the sealed package and pending generation. Review/Apply re-verifies those seals. An optional AI merge/repair is a separate owner action using an explicitly configured model; deterministic recovery does not need a model.

Setup repeats source, code-selection and package-generation checks before and after stopping the local processes. Its recovery transaction snapshots both namespaces before either selection commits. Rollback accepts only the exact installer target or its completed rollback state. Newer owner changes block overwrite. Database recovery uses qualified schema compatibility; it does not restore an old database over newer facts.

| Location below the Ada home | Purpose |
| --- | --- |
| `plugins/packages/<digest>/package` | Server immutable package bytes |
| `desktop-plugins/packages/<digest>/package` | Client-local immutable package bytes |
| `<namespace>/selection.json` | Active, previous and pending package selection |
| `<namespace>/state` | Protected plugin state |
| `<namespace>/credentials` | DPAPI credential wrappers and disconnect/reconnect receipts |
| `<namespace>/owner-actions` | Protected action and task-library receipts |
| `<namespace>/jobs` | Owned management jobs and progress |
| `plugin-compositions` | Composition preparation, repair evidence, migration receipts and handoff journals |
| `self-changes` | Original evaluation baselines, candidates and reports |
| `setup-recovery` | Installer swap, confirmation and rollback journals |

Installed server execution lives in `app/resources/server`. Client-local execution lives in `app/resources/plugin-host`, with its own Node, process helper, workers, inventory and package inputs. A client-only install does not need a local server to use palettes, views or local protected storage. Selected runtime releases carry a sealed companion `plugin-host` beside their `desktop` directory.

Client-only preparation and installation update this PC. They do not administer its connected remote server. Server-only replacement must retain a client capable of displaying the selected compiled references, or require a matching client update.

## Verify a change

Use fake services and disposable homes. Do not enable real local inference for a plugin test.

```powershell
npx tsc --noEmit
npm run build
node --test dist/tests/plugin-core.test.cjs dist/tests/plugin-runtime.test.cjs dist/tests/plugin-composition.test.cjs dist/tests/plugin-installation-preservation.test.cjs dist/tests/plugin-upgrade.test.cjs
```

Build ownership matters when several developers share a checkout. Do not overwrite `dist` while another verification run uses it. The package compiler can emit isolated artifacts to a private directory for narrower checks.

Test original references across disable/update, stale grants and revisions, cancellation after external dispatch, missing native/build inputs, and failed startup. For source work, execute independently reconstructed core and renderer behavior. For view work, verify ready/receipt messages, exact compiled references and stylesheet removal. The native installer fixture accepts an explicitly supplied disposable candidate package and checks swap/startup recovery; see [test-install-recovery-native.ts](../../scripts/test-install-recovery-native.ts).
