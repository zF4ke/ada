# Dependency audit, 24 October 2026

The plugin work exposed seven npm advisories in the existing and added dependency tree. The final resolved tree reports zero known npm vulnerabilities. This describes that registry result, not a guarantee that every dependency is free of defects.

## Runtime and parser fixes

Electron moved from 44.4.5 to 44.9.3 within the existing major version. The maintainer's advisories require at least 44.5.0 for cross-frame pointer-lock attribution and 44.9.1 for the compromised eMudhra certificate mitigation. Ada denies ordinary permission requests, but its network use still makes the certificate fix relevant. Sources: [pointer-lock advisory](https://github.com/electron/electron/security/advisories/GHSA-x562-297c-g43g), [certificate advisory](https://github.com/electron/electron/security/advisories/GHSA-jr5w-w6x2-84p9).

The compatible transitive updates are fast-uri 3.1.9 and undici 7.30.1. They address the reported URI normalization and HTTP parser issues without changing their dependent packages' major versions. Sources: [fast-uri advisories](https://github.com/fastify/fast-uri/security/advisories), [undici advisory](https://github.com/nodejs/undici/security/advisories/GHSA-xjj6-f33q-929c).

## Remove an unnecessary SDK dependency

Ada imported only `@opencode-ai/plugin/tool`. The installed 1.18.33 implementation returns its argument unchanged and attaches Zod as `tool.schema`. Ada does not use the rest of that SDK at runtime. Keeping the whole package brought an unused Effect/TOML dependency tree and an old pinned Zod.

The response capture now exports the same plain tool object directly, with Zod 4.6.7 as an explicit dependency. Its admitted arguments, session checks, one-time receipt and execution behavior remain the same. This removes 20 unnecessary installed packages instead of downgrading the OpenCode integration to npm audit's suggested 0.9.11. The patched Zod versions address constrained-collection memory exhaustion. [Zod advisory](https://github.com/colinhacks/zod/security/advisories/GHSA-mrhx-c7xc-m3w5).

Evidence artifacts include the initial and resolved `npm audit --json` reports and native UI checks on Electron 44.9.3. The final release checks also cover the response-capture boundary and packaged runtime. No real model or account is required for these checks.
