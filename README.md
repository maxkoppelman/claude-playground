# Galley

Galley is a document editor that sets your writing as LaTeX-quality pages. You type plain markup on the left: Markdown, LaTeX, or a mix of both. Typeset, paginated pages appear on the right as you write.

Galley is plain HTML, CSS and JavaScript. There is no build step and nothing to install.

## Features

- Numbered sections, equations, theorems, figures, tables, footnotes, citations and cross-references.
- Math set by KaTeX, and plots drawn from a formula or data.
- Page setup: paper size, margins, columns and typeface.
- A library of documents with templates, search, tags, pins, trash and version history.
- Fill in PDF forms that already have fields, as in Adobe Acrobat, and download them filled, flattened or original. Forms sit in the library next to your documents. Forms with security settings (an owner password, as many government and bank forms have) can be filled and downloaded filled, but not flattened.
- Import Markdown, LaTeX, HTML, plain text, PDF forms and Galley backups.
- Export to PDF, Word, LaTeX (a zip with images), Markdown, HTML, plain text and Galley source.
- Light and dark themes. Works on phones, tablets and computers.

## Run it on your computer

1. Open a terminal in this folder.
2. Run `python3 -m http.server 8000`.
3. Open http://localhost:8000 in your browser.

Any static web server works. Opening `index.html` straight from the disk also works in most browsers, but a local server is more reliable.

## Host it on GitHub Pages

1. Create a repository on GitHub and push this folder to it.
2. On GitHub, open the repository's Settings, then Pages.
3. Under Build and deployment, set Source to "Deploy from a branch".
4. Choose your main branch and the `/ (root)` folder, then select Save.
5. Wait a minute, then open the address GitHub shows on that page.

The empty `.nojekyll` file tells GitHub Pages to serve the files as they are.

You can host Galley on any other static host the same way: upload the folder as it is.

## Where your documents are kept

On claude.ai, Galley saves documents to your claude.ai account. They sync to every device where you open Galley there. PDF forms and your answers sync too, except a PDF over 32 MB, which stays in the browser where you added it.

Hosted anywhere else, it works differently:

- Documents and PDF forms are saved in the browser you use, on that device only. Another browser or device starts with an empty library.
- There is no account sync. Use Back up everything to save a backup file, and Restore a backup to bring it into another browser.
- In Chrome and Edge on a computer, Keep a copy in a folder copies every document and PDF form into a folder you choose. Choose a folder in Dropbox, iCloud Drive, OneDrive, Google Drive or a git repository to keep a copy there.
- Clearing the browser's site data deletes the documents saved in it. Keep a backup or a folder copy.

### The folder copy

Each document is saved as `<title>.galley.md`, which holds exactly what you typed. Images go in `images/<title>/`. Each PDF form is saved as `<title>.pdf` with your answers filled in, and its fields stay fillable. File names keep letters in any script; characters that file systems don't allow become hyphens. A file called `.galley-folder.json` records which file belongs to which document or form. When you rename one, its file is renamed. When you move one to the trash, its file moves into the folder's `trash` subfolder, and back out when you restore it. Galley never overwrites files it didn't write: if a name is taken, it adds a number or a short code to its own file instead.

After you reload Galley, the browser asks again before Galley may write to the folder. Select Reconnect folder in the sidebar to carry on.

To open a `.galley.md` file in Galley, use Import. It opens exactly as it was saved.

## Keyboard shortcuts

On Windows and Linux, use Ctrl in place of Cmd.

| Keys | What it does |
| --- | --- |
| Cmd+K | All commands |
| Cmd+S | Save a version to History |
| Cmd+F | Find and replace |
| Cmd+B, Cmd+I | Bold, italic |
| Cmd+M | Inline math |
| Cmd+E | Inline code |
| Cmd+Shift+8, Cmd+Shift+7 | Bulleted list, numbered list |
| Cmd+Option+1 to 3 (Ctrl+Alt+1 to 3) | Section heading levels |
| Cmd+Shift+V | Paste without converting |
| Tab, Shift+Tab | Indent a list item, or move between table cells |
| / at the start of a line | Insert a block |
| \ | LaTeX commands and symbols |
| @ | Refer to a label |
| [@ | Cite a reference |
| / in the library | Search documents |
| Option+N (Alt+N) | In a PDF form, go to the next empty field |

## Folder structure

```
index.html        The page: markup and all app styles
css/page.css      Styles for the typeset pages
css/forms.css     Styles for the PDF form viewer
js/plot.js        Plots
js/core.js        Parser and typesetter (window.Galley)
js/paginate.js    Splits the typeset document into pages
js/templates.js   Starting templates
js/library.js     Document library, account sync and folder copy
js/import.js      Importers
js/export.js      Exporters
js/forms.js       PDF forms: viewer, filling and downloads (window.GalleyForms)
js/app.js         The user interface
tools/stamp.py    Updates the cache stamps in index.html
```

Scripts load in the order listed in `index.html`. After you change a file in `css/` or `js/`, run `python3 tools/stamp.py`: it updates the `?v=` stamps in `index.html` so browsers load the new file instead of a cached copy. Each file sets a global on `window`; there are no modules.

## Third-party software

Galley loads these from public CDNs (cdnjs, jsDelivr and Google Fonts). Nothing third-party is stored in this repository.

| Library | Used for | Licence |
| --- | --- | --- |
| KaTeX | Math typesetting | MIT |
| pdf.js | Reading PDFs and drawing form pages | Apache-2.0 |
| pdf-lib | Writing PDFs and filling forms | MIT |
| @pdf-lib/fontkit | Embedding fonts in filled forms | MIT |
| Noto Sans, Noto Sans SC, Noto Sans JP, Noto Sans KR | Fonts for form answers in other scripts (Greek, Cyrillic, Chinese, Japanese, Korean), embedded as subsets | SIL Open Font Licence |
| jsPDF | PDF export | MIT |
| html2canvas | PDF export | MIT |
| docx | Word export | MIT |
| JSZip | Zip files for LaTeX, Markdown and Word export | MIT or GPLv3 (dual licensed) |
| Latin Modern fonts | Page typeface | GUST Font Licence |
| Instrument Sans, JetBrains Mono, EB Garamond, Source Serif 4 | Interface and page typefaces | SIL Open Font Licence |

The heavier libraries load only when you first use the feature that needs them, so Galley needs a connection for those features.

## Licence

No licence has been chosen for Galley yet. Add a LICENSE file to choose how others may use it.
