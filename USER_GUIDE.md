# ResearchLab user guide

## Install it on the iPad (once)

1. Open **Safari** and go to **https://raisulkabir27.github.io/Research_Lab_NotePad/**
2. Tap **Share**, then **View More**, then **Add to Home Screen**. On older iPadOS versions, "Add to Home Screen" is directly in the Share list.
3. Turn on **Open as Web App** if you see it, then tap **Add**.
4. From now on, open ResearchLab from its **Home Screen icon**, not from Safari.

> Do this **before** importing papers. The Home Screen app and Safari keep separate libraries, and Safari may erase a site's data after a week without a visit.

## Set up side by side with Claude or ChatGPT

1. In iPad **Settings**, open **Multitasking & Gestures** and choose **Windowed Apps** (iPadOS 26 or later).
2. Open ResearchLab full screen. Swipe up slightly from the bottom edge to show the Dock.
3. Drag the Claude or ChatGPT icon to the left or right edge of the screen and let go.
4. Drag the bar between the two apps to change their sizes.

## Import a paper

Tap **Import PDF** and choose one or more files from Files, iCloud Drive or Downloads. You can also drag PDFs in from the Files app.

![Library](docs/images/library.png)

The **…** button beside a paper lets you rename it, put it in a folder, add tags, mark it as important or delete it. Deleted papers wait in **Recently deleted**. The search box looks at titles and inside the papers you have opened.

## Write on a page

![Tools](docs/images/annotate.png)

The pencil writes. One finger scrolls, two fingers zoom. From top to bottom, the tools are:

| Tool               | What it does                                                                       |
| ------------------ | ---------------------------------------------------------------------------------- |
| Hand               | Read and scroll. Links and citations work here.                                    |
| Select text        | Drag across words, then highlight, underline, strike through, copy or ask.         |
| Pen, Highlighter   | Draw. Nearly straight highlighter strokes become straight.                         |
| Shapes             | Circle, rectangle, arrow, line. Tap again to change the shape.                     |
| T                  | Type a note anywhere.                                                              |
| Eraser             | Tap again to choose "Whole mark" or "Only what it touches".                        |
| Arrow pointer      | Tap a mark, or draw around several, to move, resize, recolor, copy or delete them. |
| Yellow crop button | Crop and ask. Tap again to crop around a shape.                                    |
| Undo, Redo         | One step per mark.                                                                 |

Colors are below the tools. The slanted line under them opens thickness, opacity and more colors. In half screen, the tools are at the bottom.

### Space beside the pages

Every page has blank space on its left and right for notes, arrows and questions. Write in it like on the page itself.

![Writing space](docs/images/margin.png)

- **Full screen:** the page and both spaces are visible.
- **Half screen:** the page fills the window so that you can read it. Swipe sideways with one finger to reach the space, or tap the **two-arrows button** at the top to switch between page and space.
- **Change it for one paper:** open **…** and choose Left, Both, Right or Off. Notes you already wrote always stay visible.
- **Change the width:** in the library, tap the gear, then **Reading**.
- **Still more room:** open **…** and choose **Add a note page here** for a lined, grid, dotted or blank page.

If your stylus scrolls instead of writing, turn on **Settings, Reading, Draw with a finger**.

## Crop something and ask about it

1. Tap the yellow **crop** button and drag a box around the figure, equation, table or code. Pull the handles to adjust it.
2. Tap **Ask or write a note**. Write your question under or beside the picture, or type it.
3. Pick what you want, such as **Diagram** or **Equation**, and tap **Ask Claude** or **Ask ChatGPT**.
4. Send it in whichever way you like:
   - **Drag:** press and hold the picture, then drag it into the chat beside it.
   - **Share to Claude:** opens the iPad share sheet. Your question is copied too, in case the app takes only the picture.
   - **Copy picture**, then paste it in the chat. **Copy message** copies the words.
5. When the answer is ready, copy it in Claude or ChatGPT, come back and tap **Paste answer**. It stays with the crop.

| Crop                      | Write your question           | Send it                  | Keep the answer             |
| ------------------------- | ----------------------------- | ------------------------ | --------------------------- |
| ![](docs/images/crop.png) | ![](docs/images/question.png) | ![](docs/images/ask.png) | ![](docs/images/answer.png) |

A small round pin on the page marks each crop: green has an answer, yellow is to revisit, gray has no answer yet. Tap it to open the crop again. The speech bubble in the library lists every crop from every paper.

**Only the picture and the words you see in the Ask window leave ResearchLab.** The answer appears in Claude or ChatGPT, under your own account and its usage limits.

## Export

In a paper, open **…** and tap **Export PDF**. Choose:

- **PDF with my marks:** all pages, only pages with marks, or pages you pick.
- **Original PDF:** exactly as you imported it.
- **Snippets and answers:** one page to read or print.

Tap **Create file**, then **Save or share**, then **Save to Files**.

## Back up, and move work to your PC

**Settings, Backup, Back up the library.** Save the file to iCloud Drive, OneDrive or your PC. To restore it, or to continue on the PC, open the same address there and import that file with **Import PDF**. Work from both devices is combined. Details: [Backup and restore](BACKUP_RESTORE.md).

Do this regularly. ResearchLab reminds you every two weeks. Your papers exist only on your device, and removing the Home Screen app removes them.

## Keyboard on a PC

`V` read, `T` select text, `P` pen, `H` highlighter, `E` eraser, `S` select marks, `N` type a note, `C` crop, `Ctrl Z` undo, `Ctrl Shift Z` redo, `Ctrl F` find, `Ctrl +` and `Ctrl -` zoom.
