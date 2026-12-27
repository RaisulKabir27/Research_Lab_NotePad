# Architecture

A static, client-only web app: React 19, TypeScript (strict), Vite. No backend.

```
Library ── Reader ── SheetScroller ── SheetPainter (one per nearby page)
              │            └───────── PointerController (pencil, finger, mouse)
              ├── SidePanel, ExportDialog, BackupDialog, PaperDialog
              └── SnippetWorkspace ── SheetScroller (same component) ── AskDialog
```

| Part        | Where                       | Notes                                                                                                                                                                                                  |
| ----------- | --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Storage     | `src/lib/db.ts`             | IndexedDB through Dexie: docs, files, annots, sheets (note pages), bookmarks, snippets, folders, pageText, covers, settings. Never edit a released schema version; add a new one with an upgrade step. |
| Marks       | `annotStore.ts`             | In memory for drawing. Each change is written at once. Undo history groups a whole eraser pass. Erased marks leave a small tombstone for merging.                                                      |
| Coordinates | everywhere                  | PDF points from the top left of the page as displayed. Never screen pixels. Writing space to the left of a page has negative x, so adding it does not move any mark.                                   |
| Looks       | `ink.ts`                    | One description of each mark is used by the screen, crops and the PDF export.                                                                                                                          |
| Pages       | `pdf.ts`, `painter.ts`      | PDF.js draws visible pages plus one on each side. At high zoom, the visible part is drawn again, sharp.                                                                                                |
| Input       | `pointer.ts`                | The browser scrolls natively; a touch is only stopped when it is for drawing. Fingers within 450 ms of the pencil count as a palm.                                                                     |
| Words       | `text.ts`                   | Word boxes from PDF.js text runs. Joins prose, keeps code layout, finds phrases across lines.                                                                                                          |
| Crops       | `crop.ts`                   | Rendered again from the PDF at up to 432 dpi. The writing surface has a fixed size, so handwriting is the same size on every crop.                                                                     |
| Handoff     | `share.ts`, `AskDialog.tsx` | Web Share, then clipboard, then download, each tested for before it is offered.                                                                                                                        |
| Export      | `exportPdf.ts`              | pdf-lib (@cantoo fork) adds vector marks to the original file. `pageFrame` handles rotation, crop boxes and user units.                                                                                |
| Backup      | `backup.ts`, `zip.ts`       | Streams to and from ZIP one paper at a time. Merges by record and time.                                                                                                                                |
| Offline     | `vite.config.ts`            | Workbox caches the app and PDF.js data. User files are never in that cache.                                                                                                                            |

## Decisions worth knowing

- **Highlights are blended in the canvas, not with CSS.** In WebKitGTK, `mix-blend-mode` on a canvas was ignored and highlights hid the text.
- **Encoding a crop has a fallback.** Chromium can postpone `canvas.toBlob` for ten seconds; after 600 ms the picture is encoded directly.
- **`@cantoo/pdf-lib` writes "?" for characters a font lacks**, without an error. The export checks each character and draws other scripts as pictures.
- **The color palette is docked**, because a floating one covered the margin people write in.
- **Popovers need an explicit height.** WebKit stretched the message popover to the full window height, over the page.
