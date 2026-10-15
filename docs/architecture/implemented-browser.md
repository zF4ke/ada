# Task-owned browser tools

Each task gets an isolated browser session. Ada does not copy the owner's browser profile or silently attach to an existing signed-in window.

## Observe before acting

An observation retains text, controls, frame and page identities, capture time and a viewport image. Long text and control lists are paged. Page content remains external evidence.

Actions use the latest observation and a target that still matches the observed element. Navigation or a consumed observation invalidates old targets. Click, fill and selection remain subject to Playwright's actionability checks. These checks reduce stale targeting; they cannot prove that arbitrary page code preserved a control's meaning.

Tasks can inspect owned tabs and frames. Uploads use workspace files with verified hashes. Downloads save verified bytes to a new workspace path. Unexpected dialogs are dismissed and recorded; a requested dialog response names the expected message and type.

## Sign-in and lifecycle

`browser_handoff` opens a visible temporary browser for owner interaction. Ada stops collecting input and screenshots during the handoff and waits for continuation without model polling. It retains that task's session, not another application's profile.

The browser host and descendants belong to a Windows job. Stop, session disposal and server shutdown reconcile cleanup. A dispatched action interrupted before its result becomes uncertain and is not blindly replayed.

Source: [schemas](../../apps/server/src/work/browser-schema.ts), [adapter](../../apps/server/src/work/browser.ts). [Browser tests](../../tests/browser.test.ts) use disposable local pages; they do not certify arbitrary sites or signed-in workflows.
