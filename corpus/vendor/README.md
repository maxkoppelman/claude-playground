# Vendored libraries

Copied unmodified from npm (except the gzip noted below). No build step.

| Path | Package | Version | Licence |
|---|---|---|---|
| `transformers/transformers.min.js` | @huggingface/transformers | 4.3.2 | Apache-2.0 (`transformers/LICENSE`) |
| `transformers/ort-wasm-simd-threaded.asyncify.mjs`, `.wasm.gz` | onnxruntime-web | 1.31.0-dev.20260911-2a43ec07e (the build bundled in transformers 4.3.2) | MIT |
| `pdfjs/pdf.min.mjs`, `pdfjs/pdf.worker.min.mjs`, `pdfjs/cmaps/` | pdfjs-dist | 6.5.438 | Apache-2.0 (`pdfjs/LICENSE`) |
| `umap/umap-js.min.js` | umap-js | 1.4.0 | MIT (`umap/LICENSE`) |
| `fonts/*.woff2` | EB Garamond, Instrument Sans (Google Fonts, latin + latin-ext) | — | SIL Open Font License 1.1 |

The onnxruntime wasm is 26.8 MB, which is over Cloudflare Pages' 25 MiB per-file limit, so it is stored gzipped (`gzip -9`, 6.6 MB)
and decompressed in the browser with `DecompressionStream` before being handed to onnxruntime as `wasmBinary`.
