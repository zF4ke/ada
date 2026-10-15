# Desktop observation and input

Ada can inventory visible Windows applications, select a task-scoped target and observe it. The target may be the foreground window, Ada itself or a window identity returned by `screen_windows`. The owner does not need to scroll Ada manually when the available desktop tools can do it.

Selecting a window uses normal Windows activation, followed by a bounded accessibility focus request if needed. The helper verifies the selected window and process afterward. An already-focused target is left focused, preserving editor selection. If neither request establishes verified foreground focus, the tool fails clearly. It does not bypass elevated or secure desktop restrictions.

## Fresh evidence

An observation records window, process lifetime, bounds, DPI, capture time and an image. Optional accessibility inspection returns a bounded tree and excludes password values. A tree failure leaves the screenshot available for visual inspection.

Input requires the latest valid observation and consumes it. The helper rechecks foreground window, process, focus, bounds and DPI. Available actions include clicks, pointer movement, drag, scrolling, Unicode typing and keyboard chords. Chords release every submitted key; held owner modifiers are rejected.

## Effects and limits

Input runs through durable operation admission and an owned Windows helper. Stop can terminate the helper. An interrupted dispatched action remains uncertain until the application is observed again. Windows accepting input is not proof that the requested result occurred.

Native compilation and protocol, key mapping and popup ownership checks pass. The isolated live fixture also passes capture, window selection, accessibility inspection, Unicode typing, right and middle clicks, double click, pointer movement, drag and Ctrl+A replacement. It rejects consumed observations and changed process, focus, DPI or observation age.

The fixture defines its Ctrl+A binding explicitly. The legacy .NET Framework single-line text control can ignore that shortcut even when the correct chord arrives. The check proves native chord delivery and its effect in an application with a defined binding. It does not establish every application's shortcuts or every monitor and integrity level.

Live editing qualification requires `ADA_NATIVE_SCREEN_TEST=1` and an idle desktop. Unexpected ordinary keyboard events abort the remaining qualification and report an inconclusive skip. Normal test runs do not open or focus the fixture.

Pointer input can reach the observed window and its verified same-process owned popups within the captured rectangle. Popups outside that rectangle remain unavailable. A fresh observation is required after each input; the model must inspect the result rather than treating input acceptance as task success.

Source: [schema](../../apps/server/src/work/screen-schema.ts), [adapter](../../apps/server/src/work/screen.ts), [native helper](../../apps/server/native/AdaScreen.cs). See [capabilities](../guide/capabilities.md).
