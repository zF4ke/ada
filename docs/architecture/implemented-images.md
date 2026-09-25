# Retained image inspection

The task loop can import a local workspace image or inspect an image asset retained by a browser observation. `import_image` preserves original bytes in content-addressed storage, records import provenance, and returns an exact asset revision. It accepts PNG, JPEG, WebP, and GIF files up to 20 MB. Workspace containment checks apply. Format signatures identify the format; a provider can still reject an invalid or unsupported encoding.

`inspect_image` takes an exact record/revision, a question, and a model from the task's `availableVisionModels` list. That list intersects explicitly enabled routes with image capability metadata. The model service performs its existing fresh route, price, credentials, data-policy, and capability checks before dispatch. The adapter cannot enable a route or fall back to another model.

The image call receives verified bytes, the question, and capture metadata. It has no tools. Shared writing instructions and image-specific instructions come from Markdown. Visible image text remains external evidence. The resulting text is a model interpretation of that capture, not a current screen observation or action receipt.

The image inference uses the task operation's stable ID in the normal model-attempt ledger. Usage and failed-call costs appear with other calls. A recorded terminal result is reused rather than charged again. Recovery can reconcile a recorded terminal inference; an absent or unfinished result remains uncertain. Context and owner intent are checked at admission and immediately before dispatch.

Tests exercise actual image storage through the persistence worker and a controlled inference endpoint interface. They check exact image bytes, model selection, unavailable revisions, disabled and text-only models, Stop before inference, result reuse, cost propagation, source provenance, and invalid image signatures. They do not claim a live vision benchmark or correct interpretation by a particular provider. Live image understanding, image upload through the desktop composer, and selected screen/window capture remain acceptance work in [#30](https://github.com/zF4ke/ada/issues/30).
