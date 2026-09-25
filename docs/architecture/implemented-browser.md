# Task-owned browser tools

Issue [#30](https://github.com/zF4ke/ada/issues/30) remains open. Browser interaction now runs through the task coordinator. Windows input and verified vision routing are still separate unfinished work.

`BrowserTools` owns a temporary Edge process and isolated browser context per task. It uses the installed Edge channel through Playwright Core 1.63.0. It neither attaches to existing windows nor copies an owner's profile. Missing Edge produces a tool error. The packaged server includes Playwright Core; no browser download runs at task startup.

`browser_open`, `browser_observe`, `browser_act`, and `browser_close` share the existing admission, intent, journal, and resource checks. An operation takes an exclusive claim on its task browser and a local read claim that conflicts with the unrestricted shell's local write claim. Different task browsers can proceed independently.

An observation records session identity, timestamp, URL, title, main-frame text, visible controls, frame URLs, and a viewport PNG. Text is retained as original observation evidence. The verified content-addressed PNG is an asset with an exact source link. Neither becomes owner authority. The model receives text ranges of up to 12,000 UTF-16 units and up to 200 controls, with explicit range metadata. Further observations can select later text and target ranges. These are fresh live observations, not a claim that a changing page is one immutable snapshot.

Actions require the latest observation ID and a target identity whose exact element handle remains attached. A fingerprint checks the tag, label, text, destination, type, name, and disabled attribute before and after durable dispatch admission. Navigation invalidates prior targets. A second call cannot reuse an observation consumed by an action. Playwright's actionability checks still run. This reduces stale-target mistakes; it does not prove that arbitrary page JavaScript cannot change semantics between validation and an input event.

Stop during launch or navigation closes the owned browser. Pause, completion, and normal server shutdown discard sessions. A failure after dispatch records an uncertain result and prevents automatic replay. An ordinary read failure is not evidence that an earlier action failed. Abrupt process termination still needs a dedicated process-tree containment and recovery test before claiming crash-safe browser ownership.

The adapter dismisses dialogs, closes unrequested popups, disables downloads, and excludes password and file controls. It does not yet support uploads, frame interaction, authentication handoff, or visible browser takeover. The viewport image is retained but is not automatically sent to a model. A model must not claim visual inspection merely from receiving an asset reference.

## Verification

Real headless Edge tests against a local HTTP fixture cover observation, filling, a recorded server-side click effect, duplicate-action rejection, target changes, cross-task identities, denied dispatch, unsupported URLs, Stop during navigation, and Stop while launch is pending. A persistence-worker test verifies original source origin, exact asset evidence links, and PNG hash/length validation. These use disposable sessions and no signed-in accounts or paid inference.

Official API references: [isolated contexts and their lifecycle](https://playwright.dev/docs/api/class-browsercontext), [page navigation and observations](https://playwright.dev/docs/api/class-page). Runtime tests establish the behavior used here; API availability alone does not establish end-to-end acceptance.
