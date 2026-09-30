# Task-owned browser tools

This historical report records the browser implementation before Windows input and shared-screen routing were added. Current behavior is documented in the [capabilities guide](../guide/capabilities.md), [conversation guide](../guide/conversation.md) and [verification guide](../guide/validation.md).

Issue [#30](https://github.com/zF4ke/ada/issues/30) remains open. Browser interaction now runs through the task coordinator. Windows input and verified vision routing are still separate unfinished work.

`BrowserTools` owns a temporary Edge process and isolated browser context per task. It uses the installed Edge channel through Playwright Core 1.63.0. It neither attaches to existing windows nor copies an owner's profile. Missing Edge produces a tool error. The packaged server includes Playwright Core; no browser download runs at task startup.

`browser_open`, `browser_observe`, `browser_act`, and `browser_close` share the existing admission, intent, journal, and resource checks. An operation takes an exclusive claim on its task browser and a local read claim that conflicts with the unrestricted shell's local write claim. Different task browsers can proceed independently.

An observation records session identity, timestamp, URL, title, main-frame text, visible controls, frame URLs, and a viewport PNG. Text is retained as original observation evidence. The verified content-addressed PNG is an asset with an exact source link. Neither becomes owner authority. The model receives text ranges of up to 12,000 UTF-16 units and up to 200 controls, with explicit range metadata. Further observations can select later text and target ranges. These are fresh live observations, not a claim that a changing page is one immutable snapshot.

Actions require the latest observation ID and a target identity whose exact element handle remains attached. A fingerprint checks the tag, label, text, destination, type, name, and disabled attribute before and after durable dispatch admission. Navigation invalidates prior targets. A second call cannot reuse an observation consumed by an action. Playwright's actionability checks still run. This reduces stale-target mistakes; it does not prove that arbitrary page JavaScript cannot change semantics between validation and an input event.

The browser host enters Ada's Windows job before it can run. Chromium descendants inherit that job. Playwright connects over a loopback endpoint delivered through the owned host's pipe; that endpoint is never model output. The host receives the process adapter's restricted environment rather than server credentials. Stop during launch or navigation closes the owned browser. Pause, completion, and normal server shutdown discard sessions and await the job's zero-process cleanup observation. Losing the owner's pipe terminates the job, including browser descendants.

A failure after dispatch records an uncertain result and prevents automatic replay. An ordinary read failure is not evidence that an earlier action failed. A restarted runtime cannot reuse ephemeral targets. The existing task recovery holds uncertain operations for reconciliation; losing a session is not proof that its external effect did not happen.

The adapter dismisses dialogs, closes unrequested popups, disables downloads, and excludes password and file controls. It does not yet support uploads, frame interaction, authentication handoff, or visible browser takeover. The viewport image is retained but is not automatically sent to a model. Tasks can call [inspect_image](implemented-images.md) through an enabled vision route. A model must not claim visual inspection merely from receiving an asset reference.

## Verification

Real headless Edge tests against a local HTTP fixture cover observation, filling, a recorded server-side click effect, duplicate-action rejection, target changes, cross-task identities, denied dispatch, unsupported URLs, Stop during navigation, and Stop while launch is pending. A persistence-worker test exercises the Windows-owned browser and verifies original source origin, exact asset evidence links, and PNG hash/length validation. A separate fixture launches a page that repeatedly calls a local endpoint, abruptly terminates its disposable owner process, and verifies those effects cease. These use disposable sessions and no signed-in accounts or paid inference.

Official API references: [isolated contexts and their lifecycle](https://playwright.dev/docs/api/class-browsercontext), [page navigation and observations](https://playwright.dev/docs/api/class-page). Runtime tests establish the behavior used here; API availability alone does not establish end-to-end acceptance.
