# Image Loom

**Crop, mark up, and rearrange images without leaving your Obsidian note.**

Image Loom adds a toolbar to local note images on their own line. In **Live Preview** or **Reading View**, hover over the image or tap the **⋯** in its top-left corner to crop, draw, add text, or copy. The resize handle stays in the bottom-right. Cut and move are only available in Live Preview. For very small images, click or tap the **⋯** to open a compact floating toolbar outside the image, so none of the controls are clipped.

| What you want to do | How |
| --- | --- |
| Crop | Choose **Crop**, drag a rectangle, and fine-tune it using the corner handles. |
| Draw | Choose **Draw** and use a mouse, finger or stylus. Pick a color and stroke size in the editor. |
| Add a text box | Choose **Add text box**, tap on the image, and type. Select a text box again to edit, drag, or remove it before saving. |
| Resize in the note | Drag the bottom-right handle. On touch, hold it briefly before dragging. With the handle focused, use arrow keys; hold Shift for larger steps. This changes the embed width, not the image file. |
| Move an image block | Drag the grip in Live Preview. The drop line shows the new position. The grip also accepts Up/Down keys. |
| Copy or cut | Copy places the PNG on the clipboard where the platform supports it; otherwise it copies the Markdown embed. Cut removes the embed only after a successful copy, and never deletes the attachment. |

Crop, strokes and text are combined into a new PNG when you click **Save edited copy**. Only that one embed is updated; the original file and its other uses stay unchanged. Undo and redo are available in the image editor before saving. After saving, Obsidian undo in Live Preview can restore the previous embed; it does not remove the new attachment.

For a complete example, see [how to crop and annotate a screenshot in an Obsidian note](https://tools.tanish.digital/blog/obsidian/image-loom/crop-annotate-resize-images/), including how to keep the original file and resize the embed separately.

## Latest release

[0.1.2](https://github.com/tanishdt/obsidian-image-loom/releases/tag/0.1.2)

This stability update fixes repeated resizing in Reading View and Live Preview, keeps duplicate embeds independent, preserves changes to text annotations even when switching tools or clicking Save, and makes the toolbar close reliably. It also adds a compact floating menu, improves drawing responsiveness and undo memory use on large images, and cleans up canceled gestures. Edited copies still preserve the original attachment and normal Markdown syntax. [Check supported embeds](#supported-notes-and-images) if you only see the resize handle.

## Installation

### Recommended: BRAT

1. In Obsidian, open **Settings → Community plugins**, install [BRAT](https://github.com/TfTHacker/obsidian42-brat), and enable it.
2. Run **BRAT: Add a beta plugin for testing** from the command palette.
3. Enter `https://github.com/tanishdt/obsidian-image-loom`, choose the latest release, and add the plugin.
4. Make sure **Image Loom** is enabled under **Community plugins**.

### Manual

Download **main.js**, **manifest.json**, and **styles.css** from the [latest GitHub release](https://github.com/tanishdt/obsidian-image-loom/releases/latest). Put them directly inside your vault's `.obsidian/plugins/image-loom/` folder (or the corresponding custom configuration folder), reload Obsidian, and enable **Image Loom**. The auto-generated source archive is not the install package.

## Supported notes and images

- Obsidian 1.7+; image tools work in **Live Preview** and **Reading View**. Source mode shows Markdown instead of the image.
- Works on vault image embeds on their own line, such as `![[diagram.png]]` or `![Diagram](./diagram.png)`. Place the embed between blank lines if Markdown would otherwise combine it with a paragraph. Inline images mixed with prose, list/callout embeds, remote image URLs and ambiguous Reading view embeds keep their native rendering.
- Resize controls write a normal Obsidian image-width suffix. If you had specified both width and height, resizing replaces them with a width and restores the image's natural aspect ratio.
- Edited copies are static PNGs: animations are flattened to a frame, SVGs are rasterized, and extremely large copies are scaled to fit the editor's export limits. Text and brush marks are not editable as layers after saving.
- Image Loom does not upload image contents. It uses local vault attachments, the system clipboard when requested, and Obsidian's configured attachment location for edited copies. Clipboard support depends on your device.

## Development

Requires Node.js 20+. Run `npm ci`, `npm test`, and `npm run build`. With Playwright and Chromium available, run `npm run test:browser` for the interaction and regression tests. The build produces `main.js`; distribute it with the root `manifest.json` and `styles.css`. See [TESTING.md](TESTING.md) for the in-app smoke checklist.

Issues and pull requests are welcome. Please include your Obsidian version, platform, view mode, and a minimal Markdown example without private attachments.

[MIT License](LICENSE)

Maintained by [Tanish Vijay](https://www.tanish.digital/).

## Reuse and attribution

This plugin was created by [Tanish Vijay](https://tanish.digital/). Under the [MIT License](LICENSE), you must retain the original copyright and license notices in all copies or substantial portions of the software. If you publish a fork or build on this plugin, a credit in your README such as “Based on work by Tanish Vijay” is appreciated.
