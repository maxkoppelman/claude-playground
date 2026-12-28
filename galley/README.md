# Galley

Galley is a document editor that sets your writing as LaTeX-quality pages. You type plain markup on the left: Markdown, LaTeX, or a mix of both. Typeset, paginated pages appear on the right as you write.

Galley is plain HTML, CSS and JavaScript. There is no build step and nothing to install.

## Features

- Numbered sections, equations, theorems, figures, tables, footnotes, citations and cross-references.
- Math set by KaTeX, and plots drawn from a formula or data.
- A citation machine: find a source by DOI, ISBN, URL, arXiv or PubMed ID, or title; paste BibTeX, RIS or a formatted reference; or fill it in. Galley adds it to the document and cites it, and sets citations and the reference list in APA, MLA, Chicago (author-date), Harvard, IEEE, Vancouver or numbered style (`citestyle:`). The Sources panel lists, edits and removes a document's sources. On claude.ai, when a lookup service can't be reached, Galley asks Claude to find the source with web search and shows the pages it used so you can check them.
- Page setup: document style (article, report, résumé, letter), accent colour, paper size, margins, columns, typeface and language.
- Templates that give you the headings and layout of a report, paper, problem set, lecture notes, lab report, résumé, letter, memo, meeting notes or essay, ready to fill in. Save any document as your own template.
- A library of documents with search, tags, pins, trash and version history. Select several documents to pin, tag, export or trash them together.
- Version history that shows what changed between a saved version and your text.
- Documents in other languages: set `lang:` (for example `fr`, `de`, `ja` or `ar`) and Galley translates its own words (Contents, Figure, Theorem…), uses that language's quotation marks and hyphenation, and sets Arabic, Hebrew and Persian right to left.
- Writing help: a symbol picker, table and matrix builders, closing brackets, line and section moves, writing statistics and word goals.
- Preferences for the editor's text size, typeface (including a high-legibility face), line spacing and line length, spell check, typewriter scrolling, larger interface text and reduced motion. Focus mode hides everything but your text.
- Fill in PDF forms that already have fields, as in Adobe Acrobat, and download them filled, flattened or original. Forms sit in the library next to your documents. Forms with security settings (an owner password, as many government and bank forms have) can be filled and downloaded filled, but not flattened.
- Import Word (.docx), OpenDocument (.odt), Rich Text (.rtf), Markdown, LaTeX, HTML, plain text, Jupyter notebooks, CSV and TSV tables, BibTeX references, zip files of Markdown notes (Obsidian, Notion), PDF forms and Galley backups.
- Export to PDF, Word, LaTeX (a zip with images), Markdown, HTML, EPUB, Rich Text, OpenDocument, page images (PNG), plain text and Galley source. Copy formatted text to paste into Google Docs, Gmail or Word, or export every document at once as Markdown.
- Install it as an app and use it offline when it is hosted outside claude.ai.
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

## Install it and use it offline

Hosted on GitHub Pages or any other HTTPS host, Galley is an installable web app that works without a connection.

- **Install:** in Chrome or Edge, choose Install Galley as an app from the commands (Cmd+K), or the install button in the address bar. On iPhone and iPad, tap Share, then Add to Home Screen. In Safari on a Mac, choose File, then Add to Dock.
- **Offline:** the first visit keeps a copy of Galley in the browser, and Galley says when it is ready to work offline. Libraries and fonts are kept the first time a feature uses them, so export to Word or fill in a PDF form once while online to have that feature offline too.
- **Open files:** the installed app can open `.md`, `.markdown`, `.txt` and `.tex` files from your computer's Open with menu. On Android, text and links shared to Galley become a new document.
- **Updates:** when you deploy a new version, open copies show a notice with a Reload button.

An installed app on iPhone, iPad or a Mac keeps its own library, separate from the browser's. Use Back up everything in the browser and Restore a backup in the app to move your documents across. Galley also asks the browser to keep its storage when space runs low, but a backup is still the safe way to keep your work.

How it works: `sw.js` is the service worker, `manifest.webmanifest` describes the app, `icons/` holds its icons, and `js/x/pwa.js` connects them to the page. Run `python3 tools/stamp.py` after every change, as usual: the new stamps tell open copies there is a new version. The service worker isn't used on claude.ai, from a file opened from the disk, or on `localhost`. To try it locally, open http://localhost:8000/?sw=1. Add `?sw=0` to any address to turn it off in that browser and remove the cached copy.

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
| Option+↑, Option+↓ (Alt+↑, Alt+↓) | Move lines up or down |
| Shift+Option+↑, Shift+Option+↓ (Shift+Alt+↑, Shift+Alt+↓) | Duplicate lines |
| Cmd+Shift+K | Delete lines |
| Cmd+/ | Comment out lines with % |
| Ctrl+G | Go to line |
| Cmd+Shift+X | Insert a symbol |
| Cmd+Shift+. | Focus mode (Esc leaves it) |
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
js/app.js         The user interface, and window.GalleyApp for feature modules
js/x/prefs.js     Preferences and focus mode
js/x/stats.js     Writing statistics and word goals
js/x/insert.js    Symbol picker, table and matrix builders
js/x/editing.js   Line and section moves, closing brackets, version compare
js/x/lang.js      Document language picker
js/x/exporters.js EPUB, Rich Text, OpenDocument, page images, formatted copy, export all
js/x/importers.js Word, OpenDocument, Rich Text, Jupyter, CSV, BibTeX and zip imports
js/x/mytemplates.js  Your own templates and selecting several documents
js/x/citedata.js  Citation lookups, parsing and BibTeX writing (window.GalleyCite)
js/x/cite.js      Cite a source and the Sources panel
js/x/pwa.js       Install and offline support outside claude.ai
sw.js             Service worker for offline use
manifest.webmanifest, icons/  App install details and icons
tools/stamp.py    Updates the cache stamps in index.html
```

Scripts load in the order listed in `index.html`. After you change a file in `css/` or `js/`, run `python3 tools/stamp.py`: it updates the `?v=` stamps in `index.html` so browsers load the new file instead of a cached copy. Each file sets a global on `window`; there are no modules. Feature modules in `js/x/` plug into the app through `window.GalleyApp` (events, commands and export formats), defined at the end of `js/app.js`.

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
| html2canvas | PDF export and page images | MIT |
| docx | Word export | MIT |
| JSZip | Zip files for LaTeX, Markdown, EPUB and OpenDocument export, and for reading zip, OpenDocument and Word imports | MIT or GPLv3 (dual licensed) |
| mammoth.js | Word (.docx) import | BSD-2-Clause |
| Latin Modern fonts | Page typeface | GUST Font Licence |
| Instrument Sans, JetBrains Mono, EB Garamond, Source Serif 4, Source Sans 3, Atkinson Hyperlegible | Interface, editor and page typefaces | SIL Open Font Licence |

Source lookups use the public Crossref, DOI.org, Open Library, Google Books and PubMed services, so finding a source needs a connection; nothing is sent until you press Find.

The heavier libraries load only when you first use the feature that needs them, so Galley needs a connection for those features.

## Licence

No licence has been chosen for Galley yet. Add a LICENSE file to choose how others may use it.
