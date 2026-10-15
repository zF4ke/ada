# Image evidence and inspection

Ada retains original image bytes with a verified hash, byte count and exact source revision. Images can come from attachments, workspace imports, browser observations or desktop captures. Seeing an image reference is not the same as sending its pixels to a vision model.

`inspect_image` accepts an exact retained revision, a question and an eligible vision route. The request contains verified bytes and capture metadata, with no action tools. The result is an interpretation of that capture, not a current screen observation or proof that an action succeeded.

Vision calls use the normal attempt and cost ledger. Recorded results can be reused without another charge. Capability, charging policy, owner intent and current route eligibility are checked before dispatch. A free-only route cannot silently become paid vision inference.

An image question should use the current capable route where practical. A simple visual check is not an automatic reason to select a more expensive model. Provider-native image accounting and bounded history projections prevent screenshots from being charged as enormous literal base64 text in working context.

Source: [image adapter](../../apps/server/src/work/images.ts), [attachments](../../packages/protocol/src/attachments.ts). See [desktop observation](implemented-screen.md), [browser observation](implemented-browser.md) and [model access](implemented-model-access.md).
