# Adaptive recall and plugin review

Independent standards and specification reviews used the fixed baseline `942c2bbe5791d3e7cf7f69394b7e8c9b945b967d`. Reviewers did not edit the implementation. Findings were repaired and returned for another review. The published verification record pins the candidate checked in each final review.

The release also corrects a native verification fixture. Setup intentionally probes startup in an isolated profile; the maintained fixture now launches the installed client normally before checking its real-home status. This changes verification, not production behavior. The release verification record pins the checked source and packaged artifacts.

Calendar and Discord HTTP tests explicitly select their server dependency instead of assuming bundled plugins are enabled. Both tests pass with stock and compiled-only inventories. This keeps client-only compositions testable without enabling unselected server packages.

## Standards

Zero open documented-standard findings and zero actionable Fowler smell findings remain.

The review checked documented requirements for precise errors, owned cleanup, actual UI behavior and source preservation. Failed plugin hooks now retain bounded, redacted causes. Malformed preparation results close their worker or retain unconfirmed ownership. Acquisition has an actual Stop operation. Integration instructions use the canonical prompt files.

The last review also checked secret-input handling, exact rollback comparisons, verified incoming build inputs, offline archive reuse and Setup geometry. Secret action fields use input-schema privacy annotations rather than stored credential field names. Public Google permission labels remain readable.

The real offline build also exercised dependency-cache transfer and evaluator diagnostics. Workspace aliases resolve to candidate source, failure stdout remains visible, and Electron setup requires a verified cached archive before its network-blocked installer runs.

Startup/shutdown ordering also has a deterministic entry-point regression. Accepted shutdown waits for shared cleanup, while genuine startup and cleanup failures retain their error outcome.

These are source-review conclusions. They do not claim that every third-party plugin or Windows application was executed.

## Spec

Zero open specification findings remain.

The review compared behavior with issues 116 and 117, the accepted recall and plugin contracts, and ADRs 0006 and 0007. Git selectors resolve exact revisions. Dependent disable and uninstall form one explicit change. Slot contracts refuse incompatible old code without discarding newer state.

Installer rollback and source handoff retain uninstall markers correctly and preserve newer owner reinstalls. A legacy client-only update keeps verified incoming Calendar and Discord views as build-only inputs. It enables no server packages, applies no unselected patches and changes no remote host.

Packaging reconstructs those incoming inputs through the same inventory and byte validation used by assembly. A missing host, changed package or omitted reference blocks preparation. It does not trust the composition's declared references as proof of available bytes.

Source bundling also preserves committed raw CRLF inputs under Windows Git settings. Ordinary staging replaces forced renormalization; the expected tree and clean-status checks remain. The focused regression covers normalized source, raw immutable inputs, installed round trips and rejection of actual changes.

The answer comparison uses the same subscription route and synthetic histories for both recall paths. Its [report](adaptive-recall-answers.md) includes token use, elapsed time, empirical percentiles and the small-sample limits. It makes no universal speed or quality claim.

Final full-suite results, native startup, offline composition preparation, release publication and installed-data preservation are separate release checks. Their exact outcomes belong in the published verification record rather than being inferred from these review conclusions.

Standards: zero open findings. Spec: zero open findings.
