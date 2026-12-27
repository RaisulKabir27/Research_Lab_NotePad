# ResearchLab

Read research papers on an iPad, write on them with a pencil, crop the part you do not understand, and hand it to Claude or ChatGPT. Free, no account, no server, no API key. Papers stay on the device.

- **Open the app:** https://raisulkabir27.github.io/Research_Lab_NotePad/
- **Start here:** [User guide](USER_GUIDE.md)
- [Privacy](PRIVACY.md) · [Backup and restore](BACKUP_RESTORE.md) · [iPad checklist](docs/IPAD_CHECKLIST.md)
- For developers: [Architecture](ARCHITECTURE.md) · [Test report](TEST_REPORT.md)

![Marking a page](docs/images/annotate.png)

## For developers

Needs Node 22 or newer.

```bash
npm install
npm run dev        # http://localhost:5173
npm run build      # static site in dist/
npm run samples    # sample PDFs, all invented text (needs qpdf for the locked ones)
npm run check      # types, lint, unit tests, build, browser tests
npm run webkit     # main workflow in WebKitGTK (needs webkit2gtk-driver and xvfb)
```

### Publish

`npm run publish-site` builds the app and puts it on the `gh-pages` branch. Once, in the repository: **Settings, Pages, Deploy from a branch, `gh-pages`, `/ (root)`**. The site uses relative addresses, so `dist/` also works on any other static host with HTTPS.

People who have the app open see "A new version of ResearchLab is ready". Updating never touches their papers.

### Troubleshooting

| What you see                             | What to do                                                                   |
| ---------------------------------------- | ---------------------------------------------------------------------------- |
| Blank page after publishing              | Wait two minutes. Check that Pages points to `gh-pages`, folder `/ (root)`.  |
| Old version still shown                  | Close the app fully and open it twice; the second time uses the new version. |
| "ResearchLab cannot save on this device" | Private Browsing is on. Open it from the Home Screen icon.                   |
| Tests cannot start a browser             | `npx playwright install chromium`                                            |

## Known limitations

- **Real-device testing has only begun.** The app is in use on an iPad Air (M4), but the [checklist](docs/IPAD_CHECKLIST.md) has not been completed. See the [test report](TEST_REPORT.md).
- ResearchLab cannot read answers out of Claude or ChatGPT, or put a question into an open chat by itself. No website can. You drag, share or paste, and paste the answer back.
- Websites do not receive the Pencil's double tap or squeeze, so those cannot switch tools.
- Marks in an exported PDF are fixed in place. The editable version stays in ResearchLab and in backups.
- Typed notes in Bangla, Cyrillic and other non-Latin scripts are exported as sharp pictures, so they cannot be searched in the exported file.
- Handwriting is not turned into text. Scans have no text to select or search.
- PDFs with an open password must be saved without it first.
- iPad and PC do not sync by themselves. A backup file moves work between them, and combines it.
- One backup file can hold up to 4 GB.

## License

MIT. Uses PDF.js, pdf-lib (@cantoo fork), Dexie, fflate, perfect-freehand, KaTeX, marked, DOMPurify, Lucide and Atkinson Hyperlegible, all free and open source.
