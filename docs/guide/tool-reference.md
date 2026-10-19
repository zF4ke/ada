# Structured tool reference

[Guide index](../README.md) | [Using capabilities](capabilities.md)

These are model-facing tools, not commands the owner must memorize. Use the guides for ordinary requests.

The catalog contains 102 task tools. Normal execution starts with 27 schemas before request-specific filtering. Specialized tools load through discover_tools.

## Browse contracts

| Group | Schemas |
| --- | --- |
| [Core task tools](../reference/tools/core/README.md) | 27 |
| [Google](../reference/tools/google/README.md) | 6 |
| [Discord](../reference/tools/discord/README.md) | 2 |
| [Media](../reference/tools/media/README.md) | 5 |
| [Plugins](../reference/tools/plugins/README.md) | 2 |
| [Javascript](../reference/tools/javascript/README.md) | 3 |
| [Diagnostics](../reference/tools/diagnostics/README.md) | 6 |
| [Browser](../reference/tools/browser/README.md) | 7 |
| [Screen](../reference/tools/screen/README.md) | 8 |
| [Imports](../reference/tools/imports/README.md) | 5 |
| [Documents](../reference/tools/documents/README.md) | 4 |
| [Toolkit](../reference/tools/toolkit/README.md) | 7 |
| [Self-change](../reference/tools/self-change/README.md) | 13 |
| [Delegation](../reference/tools/delegation/README.md) | 8 |
| [Automatic memory review](../reference/tools/memory-review/README.md) | 12 |
| [Conversation reads and handling](../reference/tools/conversation/README.md) | 15 |

## Context and authority

Knowledge selection, memory review and history handoff each have a restricted menu. A handoff preserves discovered tools when normal execution resumes.

A schema being present does not authorize an action or connect a provider. Ada still checks current intent, resources and adapter requirements.

Generated from the actual schemas by `scripts/export-tool-reference.ts`. Full descriptions and JSON contracts live beside each group rather than in one large appendix.