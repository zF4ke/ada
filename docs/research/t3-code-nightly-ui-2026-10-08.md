# T3 Code Nightly UI reference

The official repository is [pingdotgg/t3code](https://github.com/pingdotgg/t3code). A shallow reference clone lives in ignored `artifacts/t3code-reference`. No dependencies were installed and the reference app was not launched.

Checked main commit `65404eb75de9233c9d1068ddfd09bacfc3b0465b` and Nightly tag `v0.0.46-nightly.20261008.2801`, commit `d720210996a514368ba99f4860063110033d93fa`. The tag uses the same stock dark palette as main. Its colors are defined in [packages/shared/src/themePalettes.ts](https://github.com/pingdotgg/t3code/blob/d720210996a514368ba99f4860063110033d93fa/packages/shared/src/themePalettes.ts).

| Role | T3 Code stock dark |
| --- | --- |
| Canvas and chrome | `#0a0a0a` |
| Surface and overlay | `#111111` |
| Hover and message | `#141414` |
| Border | `#191919` |
| Input | `#1e1e1e` |
| Primary text | `#f5f5f5` |
| Sidebar | `#000000` |

Ada adopts this neutral surface hierarchy while retaining its aqua action, focus and selection colors. Its muted text stays lighter than T3 Code's `#818181` to keep small Windows utility labels readable. The composer and model navigation share the canvas color. Raised controls and messages use the next neutral surface rather than a blue or green tint.

The palette is stored in Ada's existing semantic token file. Remaining tinted attachment and embedding control surfaces now use those same tokens. No new theme library or runtime dependency is needed.

T3 Code keeps pending work in a compact row with a spinner and an accessible phase label in [ComposerActivityStatus.tsx](https://github.com/pingdotgg/t3code/blob/d720210996a514368ba99f4860063110033d93fa/apps/web/src/components/chat/ComposerActivityStatus.tsx). Its [AgentElapsed.tsx](https://github.com/pingdotgg/t3code/blob/d720210996a514368ba99f4860063110033d93fa/apps/web/src/components/chat/AgentElapsed.tsx) derives duration from real activation timestamps, uses tabular numbers and stops ticking when work settles.

Ada's reply progress follows those useful choices. It presents actual public stages, elapsed time and an available retry countdown in its existing inline activity row beside Stop. It does not display private reasoning. Polling runs only while a reply is pending and avoids overlapping reads. This gives waiting a visible cause without another card or permanently expanded diagnostic panel.
