// Corpus embedding worker (module worker).
// Runs a small sentence-embedding model with transformers.js so the main thread never blocks.
// Everything is local: the ONNX runtime comes from ../vendor/, the model from the browser cache
// (or, the first time only, from Hugging Face). Never falls back to a CDN for the runtime.
//
// Messages in:
//   { type: 'load',   id, modelId, dims, device, dtype, expectedBytes, fallbackBytes, runtimeBytes }
//   { type: 'embed',  id, texts: string[], priority?: boolean }
//   { type: 'cancel', id }
// Messages out:
//   { type: 'load-progress', loaded, total, file }      (broadcast while loading)
//   { type: 'note', note }                              (e.g. WebGPU failed, using WASM)
//   { type: 'loaded', id, device, dtype, note }
//   { type: 'progress', id, done, total }
//   { type: 'result', id, vectors: Float32Array }       (buffer transferred)
//   { type: 'error', id, message, name }

import { pipeline, env } from '../vendor/transformers/transformers.min.js';

const RUNTIME_GZ_URL = new URL('../vendor/transformers/ort-wasm-simd-threaded.asyncify.wasm.gz', import.meta.url);
const RUNTIME_MJS_URL = new URL('../vendor/transformers/ort-wasm-simd-threaded.asyncify.mjs', import.meta.url);

const BATCH = { wasm: 32, webgpu: 64 };
const POOLING = { pooling: 'mean', normalize: true };

const state = {
  modelId: null,
  dims: 384,
  device: null,
  dtype: null,
  extractor: null,
  loading: null,        // Promise of the in-flight load
  fallbackBytes: 0,     // expected download for the processor version, if the graphics card fails later
  runtimeReady: null,   // Promise: ORT wasm binary configured
};

// ---------- progress aggregation across files ----------

const progress = { files: new Map(), expected: 0, lastPost: 0 };

function resetProgress(expected) {
  progress.files.clear();
  progress.expected = expected || 0;
  progress.lastPost = 0;
}

function reportFile(file, loaded, total, force = false) {
  const prev = progress.files.get(file) || { loaded: 0, total: 0 };
  const entry = {
    loaded: Number.isFinite(loaded) ? loaded : prev.loaded,
    total: Number.isFinite(total) && total > 0 ? total : prev.total,
  };
  if (entry.total && entry.loaded > entry.total) entry.loaded = entry.total;
  progress.files.set(file, entry);

  // Throttle: posting on every chunk floods the main thread during fast cache reads.
  const now = performance.now();
  if (!force && now - progress.lastPost < 80) return;
  progress.lastPost = now;

  let sumLoaded = 0;
  let sumTotal = 0;
  for (const f of progress.files.values()) {
    sumLoaded += f.loaded;
    sumTotal += f.total || f.loaded;
  }
  // Before every file has announced its size, the sum undercounts; the known size keeps the bar honest.
  const grandTotal = Math.max(sumTotal, progress.expected, sumLoaded);
  self.postMessage({ type: 'load-progress', loaded: sumLoaded, total: grandTotal, file });
}

function onTransformersProgress(event) {
  if (!event || !event.file) return;
  const file = String(event.file);
  if (event.status === 'progress') {
    reportFile(file, event.loaded, event.total);
  } else if (event.status === 'done') {
    const prev = progress.files.get(file);
    const size = prev ? prev.total || prev.loaded : 0;
    reportFile(file, size, size, true);
  } else if (event.status === 'initiate' || event.status === 'download') {
    if (!progress.files.has(file)) reportFile(file, 0, 0);
  }
}

// ---------- ONNX runtime (vendored wasm, gzipped) ----------

function configureRuntime(runtimeBytes) {
  if (!state.runtimeReady) {
    state.runtimeReady = (async () => {
      env.allowLocalModels = false;
      env.allowRemoteModels = true;
      env.useBrowserCache = true;
      // We hand ORT the binary ourselves; transformers' own wasm cache would otherwise try to fetch it.
      env.useWasmCache = false;

      const onnx = env.backends && env.backends.onnx;
      if (!onnx || !onnx.wasm) {
        throw new Error('The reading engine failed to start in this browser. Try a recent version of Chrome, Edge, Firefox or Safari.');
      }
      const binary = await fetchRuntime(runtimeBytes);
      // env.backends.onnx is a shallow copy of ORT's env, so .wasm is the live object: mutate it, never replace it.
      // wasmPaths must be set before the first pipeline() call, otherwise the bundle's jsdelivr default would be used.
      onnx.wasm.wasmBinary = binary;
      onnx.wasm.wasmPaths = { mjs: RUNTIME_MJS_URL.href };
      onnx.wasm.proxy = false;
      // One thread, always. With cross-origin isolation the multithreaded runtime hung at session creation in
      // testing (pthreads spawned from this module worker with a supplied wasmBinary), so never opt into it.
      onnx.wasm.numThreads = 1;
    })();
    state.runtimeReady.catch(() => { state.runtimeReady = null; });
  }
  return state.runtimeReady;
}

async function fetchRuntime(expectedBytes) {
  const label = 'ort-wasm-simd-threaded.asyncify.wasm.gz';
  let response;
  try {
    response = await fetch(RUNTIME_GZ_URL);
  } catch {
    throw new Error('Could not load the reading engine from this site. Check your connection and reload the page.');
  }
  if (!response.ok) {
    throw new Error(`Could not load the reading engine (the server answered ${response.status}). Reload the page and try again.`);
  }
  const headerLength = Number(response.headers.get('content-length')) || 0;
  const total = headerLength || expectedBytes || 0;

  let bytes;
  if (response.body && response.body.getReader) {
    const reader = response.body.getReader();
    const chunks = [];
    let loaded = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      loaded += value.byteLength;
      reportFile(label, loaded, Math.max(total, loaded));
    }
    bytes = new Uint8Array(loaded);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
  } else {
    bytes = new Uint8Array(await response.arrayBuffer());
  }
  reportFile(label, total || bytes.byteLength, total || bytes.byteLength, true);

  // Some servers decode .gz transparently (Content-Encoding), so only gunzip when the magic bytes say so.
  if (bytes[0] === 0x1f && bytes[1] === 0x8b) {
    if (typeof DecompressionStream === 'undefined') {
      throw new Error('This browser cannot unpack the reading engine. Update your browser and try again.');
    }
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
    bytes = new Uint8Array(await new Response(stream).arrayBuffer());
  }
  if (!(bytes[0] === 0x00 && bytes[1] === 0x61 && bytes[2] === 0x73 && bytes[3] === 0x6d)) {
    throw new Error('The reading engine file is damaged. Reload the page; if it keeps happening, clear the site data and try again.');
  }
  return bytes.buffer.byteLength === bytes.byteLength ? bytes.buffer : bytes.slice().buffer;
}

// ---------- model ----------

async function createExtractor(device, dtype) {
  const extractor = await pipeline('feature-extraction', state.modelId, {
    device,
    dtype,
    progress_callback: onTransformersProgress,
  });
  // A warm-up run surfaces GPU failures (bad drivers, lost device) now rather than mid-ingest.
  try {
    const out = await extractor(['Warm up the reader.'], POOLING);
    try {
      const data = toFloat32(out, 1);
      if (!Number.isFinite(data[0])) throw new Error('The model produced invalid numbers.');
    } finally {
      disposeTensor(out);
    }
  } catch (err) {
    // Release the failed session (GPU buffers) before a fallback creates another one.
    await disposeExtractor(extractor);
    throw err;
  }
  return extractor;
}

async function disposeExtractor(extractor) {
  try { await extractor?.dispose?.(); } catch { /* already gone */ }
}

async function load(msg) {
  if (state.extractor) {
    return { device: state.device, dtype: state.dtype, note: '' };
  }
  if (state.loading) return state.loading;

  state.loading = (async () => {
    state.modelId = msg.modelId;
    state.dims = msg.dims || 384;
    state.fallbackBytes = msg.fallbackBytes || 0;
    resetProgress((msg.expectedBytes || 0));
    await configureRuntime(msg.runtimeBytes);

    let device = msg.device === 'webgpu' ? 'webgpu' : 'wasm';
    let dtype = device === 'webgpu' ? (msg.dtype || 'fp16') : 'q8';
    let note = '';
    let gpuFailed = false;

    try {
      state.extractor = await createExtractor(device, dtype);
    } catch (err) {
      if (device !== 'webgpu') throw friendlyLoadError(err);
      const reason = err && err.message ? err.message : String(err);
      // A failed download or a full disk is not the graphics card's fault: say so instead of falling back.
      if (/fetch|network|Failed to fetch|NetworkError|load failed|quota|QuotaExceeded/i.test(reason)) throw friendlyLoadError(err);
      gpuFailed = true;
      note = 'Your graphics card could not run the model, so Corpus is using the processor instead. '
        + 'This needs the smaller version of the model.';
      self.postMessage({ type: 'note', note, detail: reason });
      device = 'wasm';
      dtype = 'q8';
      resetProgress(msg.fallbackBytes || 0);
      try {
        state.extractor = await createExtractor(device, dtype);
      } catch (err2) {
        throw friendlyLoadError(err2);
      }
    }
    state.device = device;
    state.dtype = dtype;
    return { device, dtype, note, gpuFailed };
  })();

  try {
    return await state.loading;
  } finally {
    state.loading = null;
  }
}

function friendlyLoadError(err) {
  const message = err && err.message ? err.message : String(err);
  if (/fetch|network|Failed to fetch|NetworkError|load failed/i.test(message)) {
    return new Error('Could not download the model. Check your internet connection and try again; it is only needed once.');
  }
  if (/quota|QuotaExceeded/i.test(message)) {
    return new Error('There is not enough storage space on this device to keep the model. Free some space and try again.');
  }
  return new Error(`The model could not be started: ${message}`);
}

// ---------- tensors ----------

function disposeTensor(t) {
  try { t?.dispose?.(); } catch { /* cpu tensors may not need it */ }
}

// Half-precision bits → float, for fp16 outputs delivered as raw Uint16Array.
function halfToFloat32(src) {
  const out = new Float32Array(src.length);
  for (let i = 0; i < src.length; i++) {
    const h = src[i];
    const sign = h & 0x8000 ? -1 : 1;
    const exp = (h >> 10) & 0x1f;
    const frac = h & 0x3ff;
    if (exp === 0) out[i] = sign * frac * 2 ** -24;
    else if (exp === 31) out[i] = frac ? NaN : sign * Infinity;
    else out[i] = sign * (1 + frac / 1024) * 2 ** (exp - 15);
  }
  return out;
}

function toFloat32(tensor, rows) {
  const data = tensor && tensor.data;
  if (!data) throw new Error('The model returned no output.');
  let out;
  if (data instanceof Float32Array) out = data;
  else if (tensor.type === 'float16' && data instanceof Uint16Array) out = halfToFloat32(data);
  else out = Float32Array.from(data);
  if (out.length !== rows * state.dims) {
    throw new Error(`The model returned ${out.length} numbers for ${rows} passages; expected ${state.dims} each.`);
  }
  return out;
}

// After fp16 decoding, rows may drift slightly from unit length; cheap to fix and keeps cosine = dot.
function normaliseRow(arr, offset, dims) {
  let sum = 0;
  for (let d = 0; d < dims; d++) sum += arr[offset + d] * arr[offset + d];
  if (sum > 0 && Math.abs(sum - 1) > 1e-4) {
    const inv = 1 / Math.sqrt(sum);
    for (let d = 0; d < dims; d++) arr[offset + d] *= inv;
  }
}

// ---------- job scheduler ----------
// One batch at a time, so a search query (priority) can jump ahead of a long ingest between batches,
// and so cancellation takes effect within one batch.

const jobs = [];
let running = false;

function addJob(msg) {
  const texts = Array.isArray(msg.texts) ? msg.texts.map((t) => (t == null ? '' : String(t))) : [];
  const n = texts.length;
  // Longest first: similar lengths share a batch (less padding), and memory peaks at the start.
  const order = new Uint32Array(n);
  for (let i = 0; i < n; i++) order[i] = i;
  order.sort((a, b) => texts[b].length - texts[a].length);
  jobs.push({
    id: msg.id,
    texts,
    order,
    next: 0,
    result: new Float32Array(n * state.dims),
    priority: !!msg.priority,
    cancelled: false,
  });
  pump();
}

function pump() {
  if (running) return;
  running = true;
  runJobs().finally(() => {
    running = false;
    if (jobs.length) pump();
  });
}

async function runJobs() {
  while (jobs.length) {
    const job = jobs.find((j) => j.priority) || jobs[0];
    if (job.cancelled) {
      removeJob(job);
      continue;
    }
    if (!state.extractor) {
      removeJob(job);
      self.postMessage({ type: 'error', id: job.id, message: 'The model is not loaded yet.', name: 'Error' });
      continue;
    }
    try {
      if (job.order.length === 0) {
        finishJob(job);
        continue;
      }
      await runBatch(job);
      if (job.cancelled) {
        removeJob(job);
        continue;
      }
      self.postMessage({ type: 'progress', id: job.id, done: job.next, total: job.order.length });
      if (job.next >= job.order.length) finishJob(job);
    } catch (err) {
      // The graphics card stopped responding after loading (device lost on sleep, a driver reset):
      // switch to the processor once and run the job again instead of failing every job from now on.
      if (state.device === 'webgpu' && !job.cancelled && await switchToWasm()) {
        job.next = 0;
        continue;
      }
      removeJob(job);
      const message = err && err.message ? err.message : String(err);
      self.postMessage({ type: 'error', id: job.id, message: `Embedding failed: ${message}`, name: 'Error' });
    }
  }
}

async function switchToWasm() {
  const broken = state.extractor;
  state.extractor = null;
  const switching = (async () => {
    await disposeExtractor(broken);
    self.postMessage({ type: 'note', note: 'The graphics card stopped responding; switching to the processor.' });
    resetProgress(state.fallbackBytes);
    state.extractor = await createExtractor('wasm', 'q8');
    state.device = 'wasm';
    state.dtype = 'q8';
    self.postMessage({ type: 'device', device: 'wasm', dtype: 'q8' });
    return { device: 'wasm', dtype: 'q8', note: '' };
  })();
  state.loading = switching;
  try {
    await switching;
    return true;
  } catch (err) {
    console.error(err);
    state.extractor = null;
    state.device = null;
    // Tell the page the model is gone so its next load() starts over.
    self.postMessage({ type: 'device', device: null, dtype: null });
    return false;
  } finally {
    if (state.loading === switching) state.loading = null;
  }
}

async function runBatch(job) {
  const size = BATCH[state.device] || BATCH.wasm;
  const end = Math.min(job.order.length, job.next + size);
  const indices = job.order.subarray(job.next, end);
  const batchTexts = new Array(indices.length);
  for (let k = 0; k < indices.length; k++) batchTexts[k] = job.texts[indices[k]];

  const out = await state.extractor(batchTexts, POOLING);
  try {
    const data = toFloat32(out, indices.length);
    const dims = state.dims;
    for (let k = 0; k < indices.length; k++) {
      const dst = indices[k] * dims;
      job.result.set(data.subarray(k * dims, (k + 1) * dims), dst);
      normaliseRow(job.result, dst, dims);
    }
  } finally {
    disposeTensor(out);
  }
  job.next = end;
}

function removeJob(job) {
  const at = jobs.indexOf(job);
  if (at >= 0) jobs.splice(at, 1);
}

function finishJob(job) {
  removeJob(job);
  const vectors = job.result;
  job.texts = null;
  self.postMessage({ type: 'result', id: job.id, vectors }, [vectors.buffer]);
}

// ---------- messages ----------

self.onmessage = async (event) => {
  const msg = event.data || {};
  switch (msg.type) {
    case 'load': {
      try {
        const info = await load(msg);
        self.postMessage({ type: 'loaded', id: msg.id, ...info });
      } catch (err) {
        self.postMessage({ type: 'error', id: msg.id, message: err && err.message ? err.message : String(err), name: 'Error' });
      }
      break;
    }
    case 'embed':
      addJob(msg);
      break;
    case 'cancel': {
      const job = jobs.find((j) => j.id === msg.id);
      if (job) job.cancelled = true;
      break;
    }
    case 'dispose': {
      for (const job of jobs) job.cancelled = true;
      const extractor = state.extractor;
      state.extractor = null;
      await disposeExtractor(extractor);
      break;
    }
    default:
      break;
  }
};
