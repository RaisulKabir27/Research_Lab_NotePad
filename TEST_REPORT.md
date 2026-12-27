# Test report

Version 1.1.0, 27 December 2026.

## In short

| Where                                                                               | Result                                                                                                |
| ----------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Unit and component tests                                                            | 72 of 72 pass                                                                                         |
| Browser tests, Chromium 1243 with simulated pencil and fingers                      | 61 of 61 pass                                                                                         |
| Main workflow in WebKitGTK 2.52.6, the engine family that Safari uses               | 13 of 13 checks pass                                                                                  |
| **A real iPad, Apple Pencil, Safari, the share sheet, the Claude and ChatGPT apps** | **In use on an iPad Air (M4), not tested step by step.** See the [checklist](docs/IPAD_CHECKLIST.md). |

## What the browser tests cover

- **Library:** import, several files, drag and drop, duplicates, wrong, locked and damaged files, rename, folders, tags, search inside papers, delete and bring back, delete everything.
- **Reader:** page navigation, position after a restart, zoom, rotation and half screen, links and back, contents, bookmarks, find, scans, a 300-page paper with only nearby pages in memory.
- **Writing:** strokes at the right place at every zoom and after a restart, finger scrolling without drawing, palm rejection, pinch, finger drawing, shapes and colors, both erasers, undo and redo, select, move, resize, typed notes, writing space on both sides, note pages, messages that stay clear of the tools, and papers from version 1.0 whose marks must not move.
- **Asking:** crop, adjust, crop around a shape, handwriting, the exact picture and message, clipboard, share sheet (simulated: success, cancel, picture only), saved answers with equations, revisit list. The whole flow at 1180, 820, 585 and 375 points wide.
- **Updating from 1.0.0 to 1.1.0:** the real 1.0.0 build with a marked-up paper was updated by tapping Update and by closing and opening the app. The paper stayed and the stored marks were identical. This was a one-time check in Chromium.
- **Files:** exported PDFs opened with **Poppler**, a separate PDF program, and marks checked by pixel. Rotated, cropped and unusual pages. Text still searchable. Original byte-for-byte unchanged. Backup, restore on an empty device, merge both ways, damaged backups.
- **App:** offline use, no request to any other address, installable, names and sizes of controls, dark theme, keyboard.

Pencil events on a page that already holds 1,500 strokes: 99% handled within 5 ms on the test computer. This does not predict the speed on your iPad.

## Problems found and fixed

| Found by      | Problem                                                                                                | Fix                                                         |
| ------------- | ------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------- |
| WebKit check  | Highlights covered the words                                                                           | Blended in the canvas                                       |
| Poppler check | Bangla notes were exported as "????"                                                                   | Characters are checked; other scripts are drawn as pictures |
| Repeated runs | A crop sometimes took over 5 seconds                                                                   | Direct encoding after 600 ms                                |
| Unit test     | Restoring a backup left marks of deleted snippets behind                                               | Skipped on restore                                          |
| Unit test     | "Storage full" and "share cancelled" could be missed                                                   | Errors are recognised by name                               |
| Browser test  | Pages wider than the rest ran off the screen                                                           | They are drawn smaller to fit                               |
| Looking at it | The palette covered the left margin; Share was below the fold in half screen                           | Palette docked; buttons moved up                            |
| Live site     | An import waited until the app was on screen again if you switched away                                | The paper is saved first, its cover is drawn later          |
| The iPad      | "Text copied" stretched over the whole page and blocked the pencil. Repeated in WebKitGTK: 862 px tall | The message has its own height and sits at the top          |

## Not tested

- The checklist on the iPad, from start to end.
- Real Safari on Apple devices. WebKitGTK shares its engine but not Apple's touch, pencil, clipboard and sharing code.
- Windows. The PC layout was tested in Chromium on Linux with a mouse and keyboard.
- Very large libraries (gigabytes) and low-memory behavior on an iPad.

## Run it yourself

`npm run check`, and `npm run webkit` for the WebKit part.
