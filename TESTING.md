# Manual Obsidian smoke test

`npm test` checks Markdown parsing and atomic editing helpers. `npm run test:browser` uses Playwright for Python and Chromium (`python3 -m playwright install chromium`, or set `CHROMIUM_PATH`) to exercise the editor and CodeMirror controls with a disposable Obsidian API fixture. The smoke suite covers crop, drawing, text, save, resize, reorder, clipboard, and touch interaction. The regression suite covers repeated edits, duplicate attachments, stale write refusal, draft text, undo, pointer cancellation and disposal, compact menus, and high-resolution drawing/export. This is not a substitute for testing the real Obsidian app.

Use a disposable vault and a test PNG. Never use a real vault as a release fixture.

1. Add a Markdown note containing a wiki embed, a Markdown embed with a size, two identical standalone embeds in one note, inline image markup, and fenced Markdown examples. Keep blank lines around editable blocks.
2. In Live Preview, hover the first image. Open Crop, change the crop, add a freehand stroke and a text box, move the text, undo, redo, and save. Check the new PNG and that the other uses of the original still show the original.
3. Change display width using the bottom-right handle, then undo. Switch to Reading View, hover over a standalone embed, and verify Crop, Draw, and Add text. Save a crop and verify the original is kept. Resize and reopen the note to check the width persisted. Repeat using a touch hold on mobile.
4. Drag an image to just before a paragraph, past a heading and near a fenced code block. The drop line must not appear inside the fence. Test the arrow-key move, then undo in Live Preview.
5. Copy and cut: paste to confirm the clipboard contents; cut must never delete the original attachment. Try canceling a drag and changing the note before saving an edit.
6. Toggle Source mode and disable the plugin. Verify the note remains ordinary Obsidian Markdown. Enable again and try the touch menu, crop, drawing and resize gestures on an actual mobile device.

## 0.1.2 verification

- Original 0.1.1 was reproduced in Chromium: second Reading resize refused a valid edit; the hover toolbar remained visible after explicit closure; and an existing text annotation could lose typed changes when saved without clicking Apply.
- 11 model tests, the desktop/mobile interaction smoke suite, and 16 browser regression scenarios passed with the revised source. The large-image test exports the full 3200×2400 source while coalescing 180 rapid input events. Original source attachment retention and concurrent-edit refusal are explicitly checked.
- Native Obsidian 1.16.2 launch was attempted against a disposable vault, but the managed execution environment refused Electron's process-singleton Unix socket. Native desktop and actual Android Obsidian remain unverified. The harness uses actual CodeMirror and Chromium with a mock Obsidian API.
