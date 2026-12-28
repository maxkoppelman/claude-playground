# Corpus — a map of everything you have read

Drop in a folder of PDFs, Markdown, text and Word files. Corpus splits them into passages, reads each one with a small
language model that runs in the browser, and lays them out as a map where related ideas sit together. Nothing leaves
the device: the only network request is the one-time model download.

- **Add files:** drag files or whole folders anywhere, or use Add files / Add a folder. PDFs are read with pdf.js
  (paragraphs rebuilt from the page, hyphenation and running headers removed); scanned PDFs with no text layer are flagged.
- **The map:** zoom and pan like an atlas. Region names (small caps) recede as you zoom in, and place names (italic)
  appear. Hover a point to preview it; click to read it in context with its file, page and section. Colour points by
  document, region or date.
- **Search:** *Meaning* finds the passages closest in meaning and lights them up in gilt; *Words* filters to passages
  containing every word. Every passage has **More like this**.
- **Connections:** which documents overlap most, with the passages that link them.
- **List view:** everything the map offers, as an accessible list grouped by region and place.
- **Keyboard:** `/` search, `Esc` clear or close. On the map: arrows pan, `+`/`-` zoom, `0` resets, `Enter` reads the
  passage under the centre crosshair.
- **Storage:** documents, passages, vectors and the layout are kept in IndexedDB, so reopening is instant and adding
  files only reads the new ones. **Export corpus** saves everything as one `.corpus` file; **Import corpus** opens one.
  **Delete everything from this device** removes the documents, the map, the downloaded model and settings.
- **Install:** it's a PWA. Open it and use Share → Add to Home Screen (iPhone) or Install (Chrome).

## The model

[all-MiniLM-L6-v2](https://huggingface.co/Xenova/all-MiniLM-L6-v2) (sentence-transformers, ONNX build by Xenova),
22.7M parameters, 384-dimension embeddings, Apache-2.0 licence. It runs through transformers.js in a Web Worker:

| Version | When | Download |
|---|---|---|
| Faster (WebGPU, fp16) | the browser has WebGPU with 16-bit shaders | 45.3 MB model + 6.6 MB runtime ≈ 52 MB |
| Smaller (WASM, 8-bit) | otherwise, or when you choose it | 23.0 MB model + 6.6 MB runtime ≈ 30 MB |

The model comes from Hugging Face once and is cached by the browser; the runtime is served from `vendor/`.
The embedder sits behind a small interface in `js/embedder.js` (`load`, `embed`, `embedQuery`), so another model can be
swapped in by changing `MODEL` there and re-generating the sample.

## How it's built

Plain HTML, CSS and ES modules, no build step, relative URLs only. Libraries are vendored in `vendor/` (see
`vendor/README.md` for versions and licences).

| File | Job |
|---|---|
| `index.html` | markup and styles |
| `js/app.js`, `js/ui-*.js` | state, panels, list view, search, flows |
| `js/ingest.js`, `js/docx.js` | text extraction (PDF, Markdown, text, .docx) and passage splitting |
| `js/embedder.js`, `js/embed-worker.js` | the embedding model in a worker (WebGPU, WASM fallback) |
| `js/layout.js`, `js/layout-worker.js` | PCA → UMAP (animated), k-means regions and places, c-TF-IDF labels, placing new passages |
| `js/connections.js` | document overlap from the nearest-neighbour graph |
| `js/map.js` | the WebGL2 map: points, graticule, density contours, labels |
| `js/store.js` | IndexedDB and the `.corpus` file format |
| `sw.js`, `manifest.webmanifest`, `icons/` | offline support and install |

Measured in Chrome on an Apple M5 laptop with 50,000 synthetic passages: layout 25 s, reopening from IndexedDB 0.2 s,
map work per frame about 1.5 ms (4 ms worst) while zooming. The WASM model embeds about 12 passages a second;
WebGPU is several times faster.

## The example

"Try an example" opens eleven Federalist Papers (Nos. 1, 2, 10, 15, 23, 39, 47, 51, 70, 78, 84; public domain, from
Project Gutenberg) with precomputed embeddings: `sample/federalist.corpus`, made from `sample/source/*.md` by running
the app's own ingest, embedder (WASM, 8-bit) and layout in the browser and exporting the result.

To regenerate it after changing the splitter or the model, serve the repo, open `corpus/`, and in the console run the
same steps: `extractFile` each source, `createEmbedder({prefer:'wasm'}).embed(texts)`, `runLayout`, then
`exportCorpus` with `meta.isSample = true`, and save the blob as `sample/federalist.corpus`. Bump `CACHE` in `sw.js` so
installed copies pick it up.

## Releasing

Bump `CACHE` in `sw.js` whenever any file changes; vendored files and the sample are served cache-first.
