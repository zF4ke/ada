# Owner-selected screen sharing on Windows

Checked 2026-09-25 against Electron 44.4.5 tagged documentation and the installed TypeScript declarations. This note recommends implementation choices; no application or capture session was launched. It follows the local-runtime boundary in ADR 0001 and the model-admission boundary in ADR 0002.

## Selection and permission

Use `desktopCapturer.getSources({ types: ['screen', 'window'] })` in Electron main to populate an owner-visible picker. Thumbnails belong to that picker, not task observation. Setting either thumbnail dimension to zero avoids thumbnail capture work when only source metadata is needed. `getDisplayMedia` cannot select a source through `deviceId`. [Electron desktopCapturer](https://www.electronjs.org/docs/latest/api/desktop-capturer)

The selected source goes through `session.setDisplayMediaRequestHandler`. `useSystemPicker` is experimental and macOS 15+ only in this version, so it does not supply a Windows picker. Return `{ video: selectedSource }` without `audio`; request `{ video: { frameRate: 1 }, audio: false }` in the renderer. This limits the local capture track. Ada sends a frame only when a task requests one. Electron's loopback option captures system audio. Reject unexpected audio requests and verify the resulting stream has no audio tracks. [Electron 44.4.5 session API](https://raw.githubusercontent.com/electron/electron/v44.4.5/docs/api/session.md)

Implement both session permission handlers. Allow `display-capture` only for the intended local capture renderer and an active owner-selected grant. Check the requesting frame and origin again in the display-media handler; the frame can disappear during navigation. A blanket `media` grant unnecessarily includes camera and microphone access. Keep the pending selection single-use, bounded in time, and tied to a share generation. [Electron permission handling](https://www.electronjs.org/docs/latest/api/session#sessetpermissioncheckhandlerhandler)

The packaged Windows fixture subsequently established that Electron 44.4.5 invokes the request handler with `permission: media` and an empty `mediaTypes` array for this video-only display request. Ada permits that exact case only for its main document while a selected-source grant is pending. Explicit camera and microphone device requests remain denied; the native fixture checks microphone denial during sharing. The display-media handler still binds the request to the chosen source and rejects audio.

The web specification requires transient activation for `getDisplayMedia`. Start it from the owner's click, with a picker shown by the request handler if necessary. Do not assume a hidden renderer started through asynchronous IPC inherits activation. That path needs an Electron integration check before adoption. [Screen Capture specification](https://w3c.github.io/mediacapture-screen-share/#dom-mediadevices-getdisplaymedia)

## Stream ownership and stop

Keep one live local stream for the owner's selected source. Do not poll `getSources` thumbnails to simulate it. Source IDs contain a window handle or a sequential screen number; a screen number is not its displayed name index. Treat IDs as session selections, not durable identity or permission. Never recover a lost source by selecting another window with the same title. [Electron source identifiers](https://raw.githubusercontent.com/electron/electron/v44.4.5/docs/api/structures/desktop-capturer-source.md)

Source closure must end its track. Temporary inaccessibility can mute it; the specification leaves the platform's definition of inaccessible open, including minimized windows and disconnected monitors. Listen for `ended`, `mute`, and `unmute`, and check state at observation time. A selected window does not imply every future replacement window is authorized. [Closed and minimized display surfaces](https://w3c.github.io/mediacapture-screen-share/#closed-and-minimized-display-surfaces)

Show the source name, sharing state, and Stop control while sharing. Stop all stream tracks, detach the video, clear pending captures, and revoke that share generation. `video.pause()` alone does not release capture. `track.stop()` sets `readyState` to `ended` without firing `ended`, so invoke cleanup directly too. Cloned tracks can keep a source alive; avoid cloning unless their ownership and stop paths are explicit. Unloading the owning document stops its capture sources. [Media Capture lifecycle](https://www.w3.org/TR/mediacapture-streams/#dom-mediastreamtrack-stop)

## Hidden rendering and fresh observations

For capture that survives hiding Ada, use a stable renderer with `backgroundThrottling: false`. Electron documents that this keeps its visibility state visible when hidden or minimized. Keep initial painting enabled. This changes scheduling and power consumption, not the availability of a minimized source window. Prefer a dedicated renderer only after checking its activation/start path; a long-lived application renderer is simpler initially. [Electron 44.4.5 window visibility](https://raw.githubusercontent.com/electron/electron/v44.4.5/docs/api/browser-window.md#page-visibility)

Play the stream in a video element. At observation time require a live, enabled, unmuted video track and nonzero video dimensions, then await a new `requestVideoFrameCallback` with a bounded timeout before drawing and encoding one image. The callback identifies newly presented frames through `presentedFrames`; it gives no strict delivery-time guarantee. `mediaTime` may be zero for live streams, and capture-time metadata is optional. Timestamp frame presentation and encoding separately rather than claiming encoding time proves capture time. [Video frame callback specification](https://wicg.github.io/video-rvfc/)

This freshness gate is a conservative design choice, not proof that Windows supplied new content. A frozen source can repeat pixels or frames, and an unchanged screen can legitimately stay identical. A timeout means observation is unavailable; never return a cached canvas as a fresh view. Do not reject identical pixels merely because they match a previous observation.

Keep capture local until an admitted task requests an observation. Encode and retain only that requested frame, associated with source, share generation, task, and timing. Stream frames must not trigger model calls, OCR, embeddings, or memory writes. This keeps idle sharing free of model token spending, although local capture still consumes resources. Reject results arriving after Stop or a source change, including results already being encoded or transferred.

## Checks before claiming continuous availability

Verify the shipped Windows build with a controlled source window: owner selection and cancellation; hiding/minimizing Ada; minimizing/restoring/closing the source; locking/unlocking Windows; monitor disconnection; renderer reload/crash; Stop during startup and frame encoding; and source switching during an observation. Test static and animated content. Verify no audio tracks, no idle network/model calls or retained images, and clear unavailable status instead of stale images. These are validation requirements, not claims established by documentation.
