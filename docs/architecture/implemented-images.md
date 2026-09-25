# Retained image inspection

The task loop can import a local workspace image or inspect an image asset retained by a browser observation. `import_image` preserves original bytes in content-addressed storage, records import provenance, and returns an exact asset revision. It accepts PNG, JPEG, WebP, and GIF files up to 20 MB. Workspace containment checks apply. Format signatures identify the format; a provider can still reject an invalid or unsupported encoding.

`inspect_image` takes an exact record/revision, a question, and a model from the task's `availableVisionModels` list. That list intersects explicitly enabled routes with image capability metadata. A task using a free route cannot select paid image inference, even if a paid vision route is enabled. The model service performs its existing fresh route, price, credentials, data-policy, and capability checks before dispatch. The adapter cannot enable a route or fall back to another model.

The image call receives verified bytes, the question, and capture metadata. It has no tools. Shared writing instructions and image-specific instructions come from Markdown. Visible image text remains external evidence. The resulting text is a model interpretation of that capture, not a current screen observation or action receipt.

The image inference uses the task operation's stable ID in the normal model-attempt ledger. Usage and failed-call costs appear with other calls. A recorded terminal result is reused rather than charged again. Recovery can reconcile a recorded terminal inference; an absent or unfinished result remains uncertain. Context and owner intent are checked at admission and immediately before dispatch.

Tests exercise actual image storage through the persistence worker and a controlled inference endpoint interface. They check exact image bytes, model selection, unavailable revisions, disabled and text-only models, Stop before inference, result reuse, cost propagation, source provenance, and invalid image signatures. They do not claim a live vision benchmark or correct interpretation by a particular provider. [Foreground capture](implemented-screen.md) supplies additional image assets. Live image understanding, image upload through the desktop composer, and broader window selection remain acceptance work in [#30](https://github.com/zF4ke/ada/issues/30).

## Live image check

On 2026-09-25, the enabled `qwen/qwen3.8-27b:free` route read a synthetic image's exact label and correctly counted its blue square and orange circle. The expected answer was authored separately and was not included in the request. Observed usage was 789 input tokens, 103 output tokens, and $0. The attempt ID is `301dbce3-899e-4004-8f2b-5e239285f08b`; the local report is `tmp/evaluations/vision-301dbce3-899e-4004-8f2b-5e239285f08b.json`.

The earlier selected GLM route returned a rate-limit error, with unknown cost, under attempt `a68d9723-e084-4f76-bfd4-4d0f5117173e`. The Qwen check was a separately selected evaluation, not an automatic runtime fallback. Neither run changed the selected application model. These are narrow conformance results, not proof of general visual accuracy or safe visual computer control.

Reproduce after building with `node dist/tests/evaluate-images.cjs --live`, or use `--model` to explicitly select another already-enabled route. Synthetic sources stay in a temporary database; model calls use the running local server's normal cost ledger. Reports and the rendered fixture are written to `tmp/evaluations`.
