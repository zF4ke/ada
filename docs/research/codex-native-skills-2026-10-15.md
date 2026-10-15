# Codex skills and Ada adapters

Checked on October 15, 2026. Ada can discover installed skills without loading their bodies into every request. Six Ada adapters now cover file artifacts, visual explanations and reusable templates. The document runtime created and rendered real DOCX, PDF, XLSX and PPTX files without a model call.

## What a skill supplies

A skill supplies instructions and supporting files. Its MCP server or host runtime supplies actual actions. Installing instructions does not connect an account, start a server or transfer a Codex-only capability. OpenAI documents that distinction in its [skill concepts](https://developers.openai.com/plugins/concepts/skills) and [plugin architecture](https://developers.openai.com/plugins/concepts/plugins).

The installed packages were inspected directly under `~/.codex/plugins/cache/openai-bundled` and `openai-primary-runtime`. Package manifests, SKILL.md metadata, referenced requirements and local license files were checked. Nothing launches during discovery.

## Installed native skills

| Skill | Installed version | Required runtime | Ada implementation |
| --- | --- | --- | --- |
| computer-use | 26.1007.71326 | Codex `node_repl`, `@oai/sky`, lifecycle hooks | Metadata exposes the dependency. Ada desktop actions use Ada's own adapter. The private native runtime is not copied. |
| visualize | 1.0.49 | Codex inline visualization renderer and response marker | `ada-visualize` uses existing verified toolkit HTML views. It does not emit a Codex-only response marker. |
| documents | 26.1013.11914 | Artifact environment, Python and document renderer | `ada-documents` uses python-docx, managed LibreOffice and PDFium. Creation, reopening and page rendering passed. |
| pdf | 26.1013.11914 | Artifact environment and PDF libraries | `ada-pdf` uses ReportLab, pypdf, pdfplumber and PDFium. Creation, text inspection and rendering passed. |
| Presentations | 26.1013.11914 | `@oai/artifact-tool` and its execution contract | `ada-presentations` uses python-pptx and LibreOffice. Editable export, reopening and slide rendering passed. |
| Spreadsheets | 26.1013.11914 | `@oai/artifact-tool` and its execution contract | `ada-spreadsheets` uses XlsxWriter, openpyxl and LibreOffice. Formula, cached value, export and rendering checks passed. |
| excel-live-control | 26.1013.11914 | ChatGPT Excel add-in and connected-document tools | Requires the actual connector. Local workbook authoring works; control of a live add-in session is not claimed. |
| template-creator | 26.1013.11914 | Codex personal template registry and artifact services | `ada-templates` creates reusable Ada skills containing references and previews. It does not create a Codex gallery entry. |

The bundled cache also contains browser, code-review, codex-app-tools and unified-computer-use packages at the inspected versions. They have no discoverable SKILL.md in this installation. Their presence on disk does not establish that their servers or tools are connected to Ada.

## System skills

All five installed `.system` skills are found through the existing global skill root.
The installed license files for openai-docs, skill-creator, skill-installer and imagegen are Apache-2.0. The inspected review-agent folder has no license file; it remains a local instruction source, without a redistribution claim.

| Skill | Portability |
| --- | --- |
| openai-docs | Documentation workflow. Its named documentation tools need an actual connection or a supported web retrieval alternative. |
| skill-creator | Portable instruction and file workflow. Ada's installed-skill registry supplies discovery and exact reads. |
| skill-installer | Public installer workflow. Ada-only installs must pass `--dest <Ada data>/skills`; the helper's default targets Codex. |
| review-agent | Read-only review instructions. They do not create a review service or another model. |
| imagegen | Its preferred `image_gen` tool is not available through Ada's current Codex session. Its API fallback needs an actual image API route and credentials. No paid request or inherited subscription entitlement is assumed. |

The source is the installed `~/.codex/skills/.system/<name>/SKILL.md`. Image generation remains a service dependency, not a file-format adapter.

## License findings changed the implementation

Plugin metadata alone was insufficient. The documents manifest declares MIT, but its skill-level LICENSE.txt restricts retention outside OpenAI Services. Computer Use, Visualize and Template Creator declare proprietary licensing. Those instruction bodies remain metadata-only in Ada.

The installed `@oai/artifact-tool` LICENSE allows internal evaluation and testing and excludes production use. Ada therefore does not link or execute that package in its production adapter. No private runtime binaries or restricted instruction bodies were copied into Ada's repository or skill directory.

These findings come from the installed package's `.codex-plugin/plugin.json`, the documents skill's `LICENSE.txt`, and `~/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/@oai/artifact-tool/LICENSE`. A package-level license label does not replace a more specific file's terms.

## Working artifact backend

`setup-artifact-runtime.mjs` explicitly creates an Ada-managed Python environment. It does not modify Codex's runtime or the owner's global Python packages. The setup receipt records the actual installed versions.

| Package | Qualified version |
| --- | --- |
| python-docx | 1.2.0 |
| ReportLab | 5.0.1 |
| pypdf | 6.20.1 |
| pypdfium2 | 5.14.0 |
| pdfplumber | 0.11.10 |
| pdf2image | 1.17.0 |
| Pillow | 12.3.0 |
| XlsxWriter | 3.2.9 |
| openpyxl | 3.1.5 |
| python-pptx | 1.0.2 |

The libraries document their public APIs at [python-docx](https://python-docx.readthedocs.io/), [python-pptx](https://python-pptx.readthedocs.io/), [XlsxWriter](https://xlsxwriter.readthedocs.io/), [openpyxl](https://openpyxl.readthedocs.io/), [pypdf](https://pypdf.readthedocs.io/) and [pypdfium2](https://pypdfium2.readthedocs.io/). Office rendering uses the managed LibreOffice 26.8.1 installation recorded by Ada's separate renderer setup.

`load_workspace_dependencies` returns executable paths, available formats, the managed renderer and a receipt hash. It creates only a task-local build directory. Setup requires an explicit invocation; discovery never downloads dependencies. Missing files are reported as missing capabilities rather than replaced with a hidden runtime.

Qualification used a disposable task workspace. It verified saved DOCX text, saved PDF text, an XLSX formula and its cached total, and the saved PPTX slide count. Each format then produced a page PNG through LibreOffice or PDFium. This proves those concrete operations, not parity with every Codex artifact API.

## Discovery and context

- Ada's own skill directory is a first-class root alongside project, global and configured roots.
- Native plugin discovery selects the newest valid cached version. It does not claim that every cached plugin is enabled in Codex.
- Catalog output contains metadata, compatibility requirements and adapter names. Exact selected bodies and references are read separately.
- Plugin references may reach sibling docs within the same declared package. They cannot escape that package through `..` or a filesystem link.
- Restricted native skills reject body reads and point to an Ada adapter where one exists.
- Existing task guidance retains selected skill instructions across compaction. The entire catalog is not copied into every model request.

Tests cover version selection, body-free discovery, restricted licenses, plugin reference boundaries, missing runtimes, managed renderer discovery, cancellation and task build-directory containment. Existing skill read tests continue to cover UTF-8 paging, changed manifests and stale identities.

## Public catalog

The [openai/skills README](https://github.com/openai/skills/blob/49f948faa9258a0c61caceaf225e179651397431/README.md) now marks that repository deprecated and points to [openai/plugins](https://github.com/openai/plugins). Its latest inspected commit is `49f948f`, dated June 24, 2026. It contains 39 curated entries. The former experimental path returned 404.

The newer [openai/plugins catalog](https://github.com/openai/plugins/tree/0722921d5542fc593105c27bd52630babd8b8c2a/plugins) has 62 plugin directories at commit `0722921`, dated October 8, 2026. These are plugin examples, often with service or MCP dependencies. Installing their instruction folders alone would not implement those connections.

Ten Apache-licensed public workflows were installed into Ada's own skill directory using the official installer with a pinned ref and explicit destination. Other entries remain candidates or require a service connection. Per-entry licenses were checked, including uppercase `LICENSE.TXT` files. The catalog contains 26 Apache-2.0 entries, five MIT entries and eight governed by Figma Developer Terms.

| Public skill | License | Ada status or requirement |
| --- | --- | --- |
| [aspnet-core](https://github.com/openai/skills/tree/49f948faa9258a0c61caceaf225e179651397431/skills/.curated/aspnet-core) | Apache-2.0 | Portable instructions; target SDK must be installed |
| [chatgpt-apps](https://github.com/openai/skills/tree/49f948faa9258a0c61caceaf225e179651397431/skills/.curated/chatgpt-apps) | Apache-2.0 | Documentation tools or supported web retrieval required |
| [cli-creator](https://github.com/openai/skills/tree/49f948faa9258a0c61caceaf225e179651397431/skills/.curated/cli-creator) | Apache-2.0 | Installed in Ada skills |
| [cloudflare-deploy](https://github.com/openai/skills/tree/49f948faa9258a0c61caceaf225e179651397431/skills/.curated/cloudflare-deploy) | Apache-2.0 | Deployment account and supported CLI or connector required |
| [define-goal](https://github.com/openai/skills/tree/49f948faa9258a0c61caceaf225e179651397431/skills/.curated/define-goal) | Apache-2.0 | Codex goal tools need an Ada task adapter |
| [figma-code-connect-components](https://github.com/openai/skills/tree/49f948faa9258a0c61caceaf225e179651397431/skills/.curated/figma-code-connect-components) | Figma Developer Terms | Figma account and tools required |
| [figma-create-design-system-rules](https://github.com/openai/skills/tree/49f948faa9258a0c61caceaf225e179651397431/skills/.curated/figma-create-design-system-rules) | Figma Developer Terms | Figma account and tools required |
| [figma-create-new-file](https://github.com/openai/skills/tree/49f948faa9258a0c61caceaf225e179651397431/skills/.curated/figma-create-new-file) | Figma Developer Terms | Figma account and tools required |
| [figma-generate-design](https://github.com/openai/skills/tree/49f948faa9258a0c61caceaf225e179651397431/skills/.curated/figma-generate-design) | Figma Developer Terms | Figma account and tools required |
| [figma-generate-library](https://github.com/openai/skills/tree/49f948faa9258a0c61caceaf225e179651397431/skills/.curated/figma-generate-library) | Figma Developer Terms | Figma account and tools required |
| [figma-implement-design](https://github.com/openai/skills/tree/49f948faa9258a0c61caceaf225e179651397431/skills/.curated/figma-implement-design) | Figma Developer Terms | Figma account and tools required |
| [figma-use](https://github.com/openai/skills/tree/49f948faa9258a0c61caceaf225e179651397431/skills/.curated/figma-use) | Figma Developer Terms | Figma account and tools required |
| [figma](https://github.com/openai/skills/tree/49f948faa9258a0c61caceaf225e179651397431/skills/.curated/figma) | Figma Developer Terms | Figma account and tools required |
| [gh-address-comments](https://github.com/openai/skills/tree/49f948faa9258a0c61caceaf225e179651397431/skills/.curated/gh-address-comments) | Apache-2.0 | Installed in Ada skills |
| [gh-fix-ci](https://github.com/openai/skills/tree/49f948faa9258a0c61caceaf225e179651397431/skills/.curated/gh-fix-ci) | Apache-2.0 | Installed in Ada skills |
| [hatch-pet](https://github.com/openai/skills/tree/49f948faa9258a0c61caceaf225e179651397431/skills/.curated/hatch-pet) | Apache-2.0 | ChatGPT pet service required |
| [jupyter-notebook](https://github.com/openai/skills/tree/49f948faa9258a0c61caceaf225e179651397431/skills/.curated/jupyter-notebook) | Apache-2.0 | Installed in Ada skills |
| [linear](https://github.com/openai/skills/tree/49f948faa9258a0c61caceaf225e179651397431/skills/.curated/linear) | Apache-2.0 | Linear account and tools required |
| [migrate-to-codex](https://github.com/openai/skills/tree/49f948faa9258a0c61caceaf225e179651397431/skills/.curated/migrate-to-codex) | Apache-2.0 | Codex setup workflow, not an Ada runtime |
| [netlify-deploy](https://github.com/openai/skills/tree/49f948faa9258a0c61caceaf225e179651397431/skills/.curated/netlify-deploy) | Apache-2.0 | Deployment account and supported CLI or connector required |
| [notion-knowledge-capture](https://github.com/openai/skills/tree/49f948faa9258a0c61caceaf225e179651397431/skills/.curated/notion-knowledge-capture) | MIT | Notion account and tools required |
| [notion-meeting-intelligence](https://github.com/openai/skills/tree/49f948faa9258a0c61caceaf225e179651397431/skills/.curated/notion-meeting-intelligence) | MIT | Notion account and tools required |
| [notion-research-documentation](https://github.com/openai/skills/tree/49f948faa9258a0c61caceaf225e179651397431/skills/.curated/notion-research-documentation) | MIT | Notion account and tools required |
| [notion-spec-to-implementation](https://github.com/openai/skills/tree/49f948faa9258a0c61caceaf225e179651397431/skills/.curated/notion-spec-to-implementation) | MIT | Notion account and tools required |
| [openai-docs](https://github.com/openai/skills/tree/49f948faa9258a0c61caceaf225e179651397431/skills/.curated/openai-docs) | Apache-2.0 | Documentation tools or supported web retrieval required |
| [pdf](https://github.com/openai/skills/tree/49f948faa9258a0c61caceaf225e179651397431/skills/.curated/pdf) | Apache-2.0 | Installed in Ada skills |
| [playwright-interactive](https://github.com/openai/skills/tree/49f948faa9258a0c61caceaf225e179651397431/skills/.curated/playwright-interactive) | Apache-2.0 | Persistent JavaScript session and Playwright required |
| [playwright](https://github.com/openai/skills/tree/49f948faa9258a0c61caceaf225e179651397431/skills/.curated/playwright) | Apache-2.0 | Installed in Ada skills |
| [render-deploy](https://github.com/openai/skills/tree/49f948faa9258a0c61caceaf225e179651397431/skills/.curated/render-deploy) | Apache-2.0 | Deployment account and supported CLI or connector required |
| [screenshot](https://github.com/openai/skills/tree/49f948faa9258a0c61caceaf225e179651397431/skills/.curated/screenshot) | Apache-2.0 | Installed in Ada skills |
| [security-best-practices](https://github.com/openai/skills/tree/49f948faa9258a0c61caceaf225e179651397431/skills/.curated/security-best-practices) | Apache-2.0 | Installed in Ada skills |
| [security-ownership-map](https://github.com/openai/skills/tree/49f948faa9258a0c61caceaf225e179651397431/skills/.curated/security-ownership-map) | Apache-2.0 | Installed in Ada skills |
| [security-threat-model](https://github.com/openai/skills/tree/49f948faa9258a0c61caceaf225e179651397431/skills/.curated/security-threat-model) | Apache-2.0 | Installed in Ada skills |
| [sentry](https://github.com/openai/skills/tree/49f948faa9258a0c61caceaf225e179651397431/skills/.curated/sentry) | Apache-2.0 | Sentry API credentials required |
| [speech](https://github.com/openai/skills/tree/49f948faa9258a0c61caceaf225e179651397431/skills/.curated/speech) | Apache-2.0 | OpenAI API route and key required |
| [transcribe](https://github.com/openai/skills/tree/49f948faa9258a0c61caceaf225e179651397431/skills/.curated/transcribe) | Apache-2.0 | OpenAI API route and key required |
| [vercel-deploy](https://github.com/openai/skills/tree/49f948faa9258a0c61caceaf225e179651397431/skills/.curated/vercel-deploy) | MIT | Deployment account and supported CLI or connector required |
| [winui-app](https://github.com/openai/skills/tree/49f948faa9258a0c61caceaf225e179651397431/skills/.curated/winui-app) | Apache-2.0 | Portable instructions; target SDK must be installed |
| [yeet](https://github.com/openai/skills/tree/49f948faa9258a0c61caceaf225e179651397431/skills/.curated/yeet) | Apache-2.0 | Authenticated GitHub CLI and requested publication |
