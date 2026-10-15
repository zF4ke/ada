# Reuse data in JavaScript

Ask Ada to keep data loaded while it calculates, inspects or transforms it. One task can reuse a persistent Node JavaScript session across several tool calls.

> Load this CSV once, inspect the categories and keep the parsed rows while we check several totals. Save the final result and verify the file.

## What stays available

Variables, functions and awaited imports survive later calls in the same running session. Standard output, errors, expression results and emitted image references return as structured evidence. A long evaluation can yield; Ada polls that cell before evaluating more code.

An idle session allows ordinary file and browser work to continue. A pending cell must finish or be cancelled before its task completes.

## What resets the session

Stop, explicit reset, task completion and server restart discard its variables. Owned child processes are cancelled with it. A restarted server does not replay earlier code to rebuild state.

Save useful results as files. Retained task history preserves completed observations and exact recovery references after context compaction, but it cannot restore an in-memory object.

## Use the right runtime

Node runs with normal user access, like Ada's shell tools. It is not a sandbox. This runtime does not automatically provide another product's browser objects or proprietary SDKs. Browser and computer actions still use their own adapters.

The model-facing tools are `javascript`, `javascript_poll` and `javascript_reset`. You do not need their syntax for an ordinary request. See [Tool reference](tool-reference.md) for exact contracts.
