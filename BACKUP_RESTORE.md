# Backup and restore

![Backup settings](docs/images/backup.png)

## Make a backup

1. In the library, tap the gear, then **Backup**.
2. Tap **Back up the library**, then **Create backup file**.
3. Tap **Save or share** and save it to Files, iCloud Drive or OneDrive.

For one paper: open it, then **…**, **Send this paper to another device**.

Turn off **Include the PDF files** for a small file when the other device already has the papers.

## Restore, or continue on another device

1. Open ResearchLab there and tap **Import PDF**, or **Settings, Backup, Import a backup**.
2. Choose the backup file and check the summary.
3. If some papers are already there, choose:
   - **Combine both** keeps marks from both devices. If the same mark was changed on both, the newer one wins. A mark erased on one device is erased on the other.
   - **Go back to the backup** replaces the marks, notes and snippets of those papers with the ones in the file.
4. Tap **Import**.

A damaged file is refused. A paper deleted on one device moves to **Recently deleted** on the other, never straight out of the library.

## What is inside

A normal ZIP file:

```
manifest.json      version, date, counts
library.json       titles, folders, tags, note pages, bookmarks, questions, answers
annotations/*.json marks, in PDF points from the top left of each page
pdfs/*.pdf         your original PDFs, unchanged
snippets/*.png     cropped pictures
README.txt         these notes in short
```

Even without ResearchLab, you can unzip it and get your PDFs and pictures back.
