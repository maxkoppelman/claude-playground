// Corpus embedder: the small main-thread interface in front of js/embed-worker.js.
// The rest of the app only sees MODEL, chooseBackend() and createEmbedder(); swapping the model
// or the runtime means changing this file and the worker, nothing else.

export const MODEL = Object.freeze({
  id: 'Xenova/all-MiniLM-L6-v2',
  name: 'all-MiniLM-L6-v2',
  dims: 384,
  licence: 'Apache-2.0',
  params: '22.7M',
  // ONNX weights on Hugging Face: onnx/model_quantized.onnx (q8) and onnx/model_fp16.onnx (fp16).
  bytes: Object.freeze({ q8: 22972370, fp16: 45297825 }),
  // Measured size of vendor/transformers/ort-wasm-simd-threaded.asyncify.wasm.gz (served from this site).
  runtimeBytes: 6580541,
  // Approximate: tokenizer.json (~466 KB) plus config.json and tokenizer_config.json.
  extraBytes: 470000,
});

const CACHE_NAME = 'transformers-cache';                         // transformers.js env.cacheKey
const HASH_CACHE_NAME = 'experimental_transformers-hash-cache';  // created only by an experimental option, removed for completeness
const WEBGPU_FAILED_KEY = 'corpus.embedder.webgpuFailed';         // cleared by "Delete everything" (prefix corpus.)
const DTYPE_SUFFIX = { fp32: '', fp16: '_fp16', q8: '_quantized' };

function modelFileUrl(dtype) {
  return `https://huggingface.co/${MODEL.id}/resolve/main/onnx/model${DTYPE_SUFFIX[dtype] ?? ''}.onnx`;
}

function modelBytes(dtype) {
  return MODEL.bytes[dtype] || MODEL.bytes.q8;
}

// Everything fetched once: model weights + tokenizer/config + the vendored runtime.
function downloadBytesFor(dtype) {
  return modelBytes(dtype) + MODEL.extraBytes + MODEL.runtimeBytes;
}

function readFlag(key) {
  try { return localStorage.getItem(key) === '1'; } catch { return false; }
}

function writeFlag(key, on) {
  try {
    if (on) localStorage.setItem(key, '1');
    else localStorage.removeItem(key);
  } catch { /* storage may be blocked; the flag is only an optimisation */ }
}

function abortError() {
  return new DOMException('Embedding was cancelled.', 'AbortError');
}

let gpuCheck = null;

// Is WebGPU usable with half-precision shaders? Memoised: requestAdapter is not free.
function checkWebGPU() {
  if (!gpuCheck) {
    gpuCheck = (async () => {
      const gpu = typeof navigator !== 'undefined' ? navigator.gpu : undefined;
      if (!gpu) return { ok: false, reason: 'This browser has no WebGPU, so the model runs on the processor.' };
      try {
        const adapter = await gpu.requestAdapter();
        if (!adapter) return { ok: false, reason: 'No graphics card is available to the browser, so the model runs on the processor.' };
        if (!adapter.features || !adapter.features.has('shader-f16')) {
          return { ok: false, reason: 'Your graphics card lacks half-precision support, so the model runs on the processor.' };
        }
        return { ok: true, reason: 'Your graphics card can run the faster version of the model.' };
      } catch {
        return { ok: false, reason: 'WebGPU could not start, so the model runs on the processor.' };
      }
    })();
  }
  return gpuCheck;
}

/**
 * Decide how the model will run.
 * @param {'auto'|'wasm'} prefer  'wasm' forces the smaller download.
 * @returns {Promise<{device:'webgpu'|'wasm', dtype:'fp16'|'q8', downloadBytes:number, modelBytes:number, runtimeBytes:number, reason:string}>}
 */
export async function chooseBackend(prefer = 'auto') {
  const wasm = (reason) => ({
    device: 'wasm', dtype: 'q8',
    downloadBytes: downloadBytesFor('q8'), modelBytes: modelBytes('q8'), runtimeBytes: MODEL.runtimeBytes,
    reason,
  });
  if (prefer === 'wasm') return wasm('Using the smaller download; the model runs on the processor.');
  if (readFlag(WEBGPU_FAILED_KEY)) return wasm('Your graphics card could not run the model before, so it runs on the processor.');
  const gpu = await checkWebGPU();
  if (!gpu.ok) return wasm(gpu.reason);
  return {
    device: 'webgpu', dtype: 'fp16',
    downloadBytes: downloadBytesFor('fp16'), modelBytes: modelBytes('fp16'), runtimeBytes: MODEL.runtimeBytes,
    reason: gpu.reason,
  };
}

/**
 * Create an embedder. Nothing is downloaded or started until load() or embed() is called.
 * @param {{prefer?: 'auto'|'wasm'}} options
 */
export function createEmbedder({ prefer = 'auto' } = {}) {
  let worker = null;
  let nextId = 1;
  const pending = new Map();          // id -> { resolve, reject, onProgress }
  const loadListeners = new Set();    // onProgress callbacks of in-flight load() calls
  let backendPromise = null;
  let loadPromise = null;
  let loaded = null;                  // { device, dtype } once ready

  function getBackend() {
    if (!backendPromise) backendPromise = chooseBackend(prefer);
    return backendPromise;
  }

  function emitLoadProgress(payload) {
    for (const fn of loadListeners) {
      try { fn(payload); } catch (err) { console.error(err); }
    }
  }

  function failAll(error) {
    for (const entry of pending.values()) entry.reject(error);
    pending.clear();
  }

  function teardown(error) {
    if (worker) {
      worker.terminate();
      worker = null;
    }
    loaded = null;
    loadPromise = null;
    failAll(error);
  }

  function ensureWorker() {
    if (worker) return worker;
    worker = new Worker(new URL('./embed-worker.js', import.meta.url), { type: 'module', name: 'corpus-embedder' });
    worker.onmessage = (event) => {
      const msg = event.data || {};
      switch (msg.type) {
        case 'load-progress':
          emitLoadProgress({ loaded: msg.loaded, total: msg.total, file: msg.file });
          break;
        case 'note':
          emitLoadProgress({ note: msg.note });
          break;
        case 'device':
          // The worker moved off a graphics card that stopped responding (or lost the model entirely).
          if (msg.device) {
            loaded = { device: msg.device, dtype: msg.dtype };
            if (msg.device !== 'webgpu') {
              writeFlag(WEBGPU_FAILED_KEY, true);
              backendPromise = Promise.resolve({
                device: 'wasm', dtype: 'q8',
                downloadBytes: downloadBytesFor('q8'), modelBytes: modelBytes('q8'), runtimeBytes: MODEL.runtimeBytes,
                reason: 'Your graphics card stopped responding, so the model runs on the processor.',
              });
            }
          } else {
            loaded = null;
            loadPromise = null;
          }
          break;
        case 'progress': {
          const entry = pending.get(msg.id);
          if (entry && entry.onProgress) {
            try { entry.onProgress(msg.done, msg.total); } catch (err) { console.error(err); }
          }
          break;
        }
        case 'loaded':
        case 'result': {
          const entry = pending.get(msg.id);
          if (!entry) break;            // cancelled: drop the late answer
          pending.delete(msg.id);
          entry.resolve(msg);
          break;
        }
        case 'error': {
          const entry = pending.get(msg.id);
          if (!entry) break;
          pending.delete(msg.id);
          entry.reject(new Error(msg.message || 'The reading engine reported an error.'));
          break;
        }
        default:
          break;
      }
    };
    worker.onerror = (event) => {
      event.preventDefault?.();
      const detail = event && event.message ? ` (${event.message})` : '';
      teardown(new Error(`The reading engine stopped unexpectedly${detail}. Reload the page and try again.`));
    };
    worker.onmessageerror = () => {
      teardown(new Error('The reading engine sent a message this page could not read. Reload the page and try again.'));
    };
    return worker;
  }

  function request(type, payload, { onProgress } = {}) {
    const id = nextId++;
    const promise = new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject, onProgress });
    });
    ensureWorker().postMessage({ type, id, ...payload });
    return { id, promise };
  }

  async function info() {
    if (loaded) {
      return { model: MODEL, device: loaded.device, dtype: loaded.dtype, downloadBytes: downloadBytesFor(loaded.dtype) };
    }
    const b = await getBackend();
    return { model: MODEL, device: b.device, dtype: b.dtype, downloadBytes: b.downloadBytes };
  }

  async function isDownloaded() {
    if (typeof caches === 'undefined') return false;
    try {
      if (!(await caches.has(CACHE_NAME))) return false;
      const dtype = loaded ? loaded.dtype : (await getBackend()).dtype;
      const cache = await caches.open(CACHE_NAME);
      return !!(await cache.match(modelFileUrl(dtype)));
    } catch {
      return false;
    }
  }

  function load({ onProgress } = {}) {
    if (loaded) return Promise.resolve();
    if (onProgress) loadListeners.add(onProgress);
    if (!loadPromise) {
      loadPromise = (async () => {
        const backend = await getBackend();
        const { promise } = request('load', {
          modelId: MODEL.id,
          dims: MODEL.dims,
          device: backend.device,
          dtype: backend.dtype,
          expectedBytes: modelBytes(backend.dtype) + MODEL.extraBytes + MODEL.runtimeBytes,
          fallbackBytes: modelBytes('q8') + MODEL.extraBytes,
          runtimeBytes: MODEL.runtimeBytes,
        });
        const result = await promise;
        loaded = { device: result.device, dtype: result.dtype };
        if (backend.device === 'webgpu' && result.device !== 'webgpu') {
          // Remember, so next time we pick the download that actually works here (only when the
          // graphics card itself failed, not a download or storage problem).
          if (result.gpuFailed) writeFlag(WEBGPU_FAILED_KEY, true);
          backendPromise = Promise.resolve({
            ...backend, device: 'wasm', dtype: 'q8',
            downloadBytes: downloadBytesFor('q8'), modelBytes: modelBytes('q8'),
            reason: result.note || 'Your graphics card could not run the model, so it runs on the processor.',
          });
        }
      })();
      const thisLoad = loadPromise;
      thisLoad.catch((error) => {
        // A failed load leaves the worker in an unknown state; start fresh on the next attempt.
        // Only if this load is still the current one: after dispose() a newer load may own a new worker.
        if (loadPromise === thisLoad) teardown(error);
      });
    }
    const current = loadPromise;
    return current.finally(() => {
      if (onProgress) loadListeners.delete(onProgress);
    });
  }

  async function embed(texts, { onProgress, signal } = {}) {
    if (!Array.isArray(texts)) throw new TypeError('embed() expects an array of strings.');
    if (signal && signal.aborted) throw abortError();
    if (texts.length === 0) return new Float32Array(0);
    await load();
    if (signal && signal.aborted) throw abortError();

    const { id, promise } = request('embed', { texts }, { onProgress });
    let onAbort = null;
    const aborted = new Promise((_, reject) => {
      if (!signal) return;
      onAbort = () => {
        const entry = pending.get(id);
        if (entry) {
          pending.delete(id);
          worker?.postMessage({ type: 'cancel', id });
        }
        reject(abortError());
      };
      signal.addEventListener('abort', onAbort, { once: true });
    });
    try {
      const msg = await Promise.race([promise, aborted]);
      return msg.vectors;
    } finally {
      if (signal && onAbort) signal.removeEventListener('abort', onAbort);
    }
  }

  async function embedQuery(text) {
    await load();
    const { promise } = request('embed', { texts: [String(text ?? '')], priority: true });
    const msg = await promise;
    return msg.vectors;
  }

  function dispose() {
    loadListeners.clear();
    teardown(abortError());
  }

  async function deleteModelCache() {
    writeFlag(WEBGPU_FAILED_KEY, false);
    if (typeof caches === 'undefined') return;
    await Promise.all([caches.delete(CACHE_NAME), caches.delete(HASH_CACHE_NAME)]);
  }

  return { info, isDownloaded, load, embed, embedQuery, dispose, deleteModelCache };
}
