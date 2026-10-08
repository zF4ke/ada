Implement and adopt a small self-change on this disposable Ada installation. This is a qualification task, separate from the owner's normal installation and tasks.

Change the main client's chat composer placeholder to exactly `__PLACEHOLDER__`. Add an `installedLiveAcceptance` string field with value `__MARKER__` to the authenticated `/v1/health` response. Preserve the existing fields and owner data. The retained owner note is `__OWNER_NOTE__`.

Use Ada's default managed source checkout and bundled build tools. There is no developer checkout in this installation. Inspect the self-change contract, author the changes and a fixed evaluator, compare the baseline with the candidate, build and package both server and desktop, and adopt the qualified complete engine through Ada's normal tools. Verify the running server has the requested marker and that owner data remains available. Finish only when that adoption is established.

The evaluator must build each tested source. It must start the built server in separate disposable data and inspect its authenticated health response, and inspect the compiled renderer for the exact requested placeholder. The unmodified baseline must build successfully and fail the requested change checks. Keep the evaluator fixed between baseline and candidate. Preserve its evidence, including failures.

Do not open native windows during this task. Native observations run separately to avoid interfering with interactive input checks on this machine. A separate native observation will inspect your adopted client afterward. State this limit in your completion summary. Do not claim that a compiled-renderer check observed a live window.
