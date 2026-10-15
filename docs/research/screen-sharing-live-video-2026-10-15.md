# Screen sharing, sampled video and model overhead

Checked 2026-10-15 against current official API documentation, Google's sample code and Ada's working tree. This is a design recommendation, not a measured comparison. No model calls, capture sessions or local inference were started.

## Recommendation

Keep Ada's local capture stream and send selected images to the chosen vision model when conversation or task work needs them. Ada already has the important part of a low-overhead screen companion: recent visual history without idle model calls. Replacing this with continuous model input would trade route compatibility and tokens for more frequent observation. It would not automatically improve text reading.

Use a provider-specific live session later if the owner needs spoken coaching that reacts while they work. That is a different interaction requirement. Preserve Ada's own task and admission boundaries in [ADR 0002](../adr/0002-model-calls-and-delegated-execution.md).

## What Ada currently sends

- The renderer requests a local display stream at 1 fps with no audio. It keeps changed frames at a maximum edge of 1280 pixels, JPEG quality 0.8. History spans the sharing session, with temporal thinning above 240 samples or 32,000,000 base64 characters. Stopping sharing clears it. A 64 by 36 RGB comparison filters near-identical images. This is local image processing, with no model, OCR or upload. [Renderer](../../apps/desktop/src/renderer/screen-sharing.tsx), [history](../../apps/desktop/src/renderer/frame-history.ts).
- When a new owner message enters conversation interpretation, bootstrap requests a fresh image and a time-scaled selection of earlier images, with optional historical images fitted to model context. The allowance starts at four older frames and adds one per ten seconds of sharing, within the 240-sample memory bound. Earlier images cover intervals across the whole unsent period, favor changed scenes, and carry timestamps. The selected model must support images. The same existing interpretation request receives them at `detail: high`; this adds image tokens, not a separate vision-model call. [Conversation bootstrap](../../apps/server/src/conversation/bootstrap.ts).
- A task can request another fresh image with `observe_shared_screen`. That path does not request history. The server waits up to eight seconds and rejects stale, mismatched or oversized results. [Tool](../../apps/server/src/work/screen.ts), [rendezvous](../../apps/server/src/work/shared-screen.ts).
- The fresh capture path requests an Electron source thumbnail at 2560 by 1440 and JPEG quality 88. It is separate from the renderer stream used for history. Its `presentedAt` is assigned after the thumbnail request, so it describes request completion, not a hardware capture timestamp. [Capture main process](../../apps/desktop/src/screen-sharing.ts).

The timeline previews captured frames on hover, focus or touch and marks which frames were actually uploaded. It does not prove the model has finished inspecting them. [Preview state](../../apps/desktop/src/renderer/screen-sharing.tsx), [preview UI](../../apps/desktop/src/renderer/share-companion.tsx).

## How the reference implementations work

Gemini Live accepts video as individual JPEG or PNG images, with a documented maximum of one frame per second. It maintains a live multimodal session, but the client is still sending sampled images. The capabilities guide documents bounded context and session duration, with session management for extensions. [Gemini Live capabilities](https://ai.google.dev/gemini-api/docs/live-api/capabilities).

Google's browser console draws its video element onto a canvas at one quarter of each original dimension, encodes JPEG and sends a frame every two seconds, or 0.5 fps. Google's Python quickstart captures the screen as JPEG once per second and sends those images using `send_realtime_input(video=blob)`. These examples demonstrate the transport, not a benchmark proving their resize choices preserve desktop text. [Browser sample](https://raw.githubusercontent.com/google-gemini/live-api-web-console/main/src/components/control-tray/ControlTray.tsx), [Python sample](https://raw.githubusercontent.com/google-gemini/cookbook/main/quickstarts/Get_started_LiveAPI.py).

Official OpenAI documentation describes Realtime image input as an `input_image` part added through `conversation.item.create`, over either a WebRTC data channel or WebSocket. This is an image-message interface; the cited guide does not establish a full-rate encoded screen-video track for model vision. [Realtime conversations](https://developers.openai.com/api/docs/guides/realtime-conversations).

Do not infer the undocumented internals of ChatGPT or Gemini's consumer screen-sharing products from these public API examples. Their preview frame rate does not establish their model sampling rate.

## Quality, latency and cost

For reading code, dialogs or documents, pixel detail matters more than repeating a blurred frame. OpenAI's vision guide recommends enlarging small text and using `original` detail where supported. It also documents image resizing and billable image tokens. A crop or higher-resolution requested image is therefore a better first intervention for unreadable text than increasing fps. The latter recommendation is an inference, not a cross-model benchmark. [Images and vision](https://developers.openai.com/api/docs/guides/images-vision).

Sending more frames helps with changes over time, such as which window opened or what disappeared before a question. It can still miss short events between samples. Ada's RGB filter and bounded temporal selection can also drop small text edits or intermediate steps. Its history is useful context, not a recording or a reliable action log. [History selection](../../apps/desktop/src/renderer/frame-history.ts).

A persistent live connection can make new observations available before a question, avoiding a capture round trip at question time. Actual response latency still depends on image processing, model generation and turn handling. No latency improvement was measured here. At one frame per second, a minute supplies 60 images; Ada grows its frame allowance with session duration, then fits optional older images to the selected context and transport budget. This is not a cost ratio, because model tokenization and caching differ.

Realtime's cost guide says responses consume conversation input, including prior items, and describes caching and truncation. Uploading an image is not the same as starting an independent response, but accumulating images still affects later response input and context. A local preview and local history consume CPU and memory; neither requires model tokens until images are sent. [Realtime costs](https://developers.openai.com/api/docs/guides/voice-latency-cost), [Ada history](../../apps/desktop/src/renderer/frame-history.ts).

## Practical next steps

1. Keep the current default. Do not add a second model that watches, captions or summarizes the screen on a timer.
2. Check actual text-reading failures before changing resolution. Prefer a focused window or requested crop, with model-supported image detail, over more full-screen images.
3. Preserve timestamped history when a question refers to a recent change. Increase its sampling or retention only for a demonstrated missed-event problem. Extra local samples can avoid extra calls, but sending extra history still costs image tokens.
4. Distinguish captured history from actually uploaded frames in the timeline. Local preview updates do not add model calls.
5. If voice coaching becomes necessary, add an explicitly selected live route with bounded image rate and context. Compare measured response latency, text accuracy and total session usage against today's image path before making it the default.
