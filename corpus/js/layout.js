/*
 * Corpus layout: main-thread interface to js/layout-worker.js.
 *
 * Each call runs in its own worker, so cancelling is instant and reliable: the worker is terminated
 * (its loops are synchronous and could not hear a "stop" message mid-flight).
 *
 * Layout = { n, xy: Float32Array(2n), fine: Int32Array(n), coarse: Int32Array(n),
 *            clusters: [{ id, level, parent, label, terms, x, y, size, radius }],
 *            knn: Int32Array(n*k), k, full, version: 1 }
 */

const WORKER_URL = new URL('./layout-worker.js', import.meta.url);
const running = new Set();

function abortError() {
  return new DOMException('The map layout was cancelled.', 'AbortError');
}

/** Copy the vector rows the worker needs (the app keeps its own array; the copy is transferred, not cloned twice). */
function copyVectors(vectors, n, dims) {
  if (!vectors || vectors.length < n * dims) {
    throw new Error('Some passages have no embedding yet, so the map cannot be drawn. Add the files again.');
  }
  return new Float32Array(vectors.subarray ? vectors.subarray(0, n * dims) : Array.prototype.slice.call(vectors, 0, n * dims));
}

function copyTexts(texts, n) {
  if (!texts || texts.length < n) throw new Error('The layout needs the text of every passage.');
  const out = new Array(n);
  for (let i = 0; i < n; i++) out[i] = typeof texts[i] === 'string' ? texts[i] : String(texts[i] ?? '');
  return out;
}

function runJob(message, transfer, { onFrame, onProgress, signal } = {}) {
  return new Promise((resolve, reject) => {
    if (signal && signal.aborted) {
      reject(abortError());
      return;
    }
    let worker;
    try {
      worker = new Worker(WORKER_URL);
    } catch (err) {
      reject(new Error(`The map layout could not start in this browser (${err.message}).`));
      return;
    }
    const job = { worker, cancel: null };
    running.add(job);

    const finish = () => {
      running.delete(job);
      worker.terminate();
      if (signal) signal.removeEventListener('abort', onAbort);
    };
    const onAbort = () => {
      finish();
      reject(abortError());
    };
    job.cancel = onAbort;
    if (signal) signal.addEventListener('abort', onAbort, { once: true });

    worker.onmessage = (event) => {
      const data = event.data || {};
      switch (data.type) {
        case 'frame':
          if (onFrame) {
            try { onFrame(data.xy); } catch (err) { console.error(err); }
          }
          break;
        case 'progress':
          if (onProgress) {
            try { onProgress(data.stage, data.fraction); } catch (err) { console.error(err); }
          }
          break;
        case 'done':
          finish();
          resolve(data.layout);
          break;
        case 'error':
          finish();
          reject(new Error(data.message || 'The map layout failed.'));
          break;
        default:
          break;
      }
    };
    worker.onerror = (event) => {
      event.preventDefault();
      finish();
      reject(new Error(`The map layout stopped unexpectedly${event.message ? ` (${event.message})` : ''}. Try Re-map.`));
    };
    worker.onmessageerror = () => {
      finish();
      reject(new Error('The map layout sent back data this browser could not read. Try Re-map.'));
    };

    try {
      worker.postMessage(message, transfer);
    } catch (err) {
      finish();
      reject(new Error(`The map layout could not receive the passages (${err.message}).`));
    }
  });
}

/**
 * Full layout of every passage.
 * onFrame(xy: Float32Array(2n)) about every 120 ms while UMAP settles (normalised like the final layout).
 * onProgress(stage: 'neighbours'|'arranging'|'regions'|'labels', fraction 0..1).
 */
export function runLayout({ vectors, n, dims, texts, onFrame, onProgress, signal } = {}) {
  let vec, txt;
  try {
    vec = copyVectors(vectors, n, dims);
    txt = copyTexts(texts, n);
  } catch (err) {
    return Promise.reject(err);
  }
  return runJob({ type: 'layout', vectors: vec, n, dims, texts: txt }, [vec.buffer], { onFrame, onProgress, signal });
}

/**
 * Place passages prev.n..n-1 without moving the existing ones. Returns a Layout for all n with full = false.
 * onProgress(stage: 'neighbours'|'labels', fraction) is optional.
 * Falls back to a full layout (full = true) when the previous map is too small to anchor on (< 50 passages).
 */
export function placeNew({ vectors, n, dims, texts, prev, signal, onProgress, onFrame } = {}) {
  if (!prev) return Promise.reject(new Error('There is no existing map to add to. Re-map the corpus.'));
  let vec, txt;
  try {
    vec = copyVectors(vectors, n, dims);
    txt = copyTexts(texts, n);
  } catch (err) {
    return Promise.reject(err);
  }
  const prevCopy = {
    n: prev.n,
    xy: prev.xy,
    fine: prev.fine,
    coarse: prev.coarse,
    clusters: prev.clusters,
    knn: prev.knn,
    k: prev.k,
    full: prev.full,
    version: prev.version,
  };
  return runJob({ type: 'place', vectors: vec, n, dims, texts: txt, prev: prevCopy }, [vec.buffer], { onFrame, onProgress, signal });
}

/** Stop every layout in progress; their promises reject with an AbortError. */
export function cancelLayout() {
  for (const job of Array.from(running)) job.cancel();
}
