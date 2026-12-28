// Corpus persistence: IndexedDB for the working corpus, and a single-file
// binary export (".corpus") for moving a corpus between devices.
//
// Database "corpus", version 1:
//   docs      key: id                        Document records
//   passages  key: id, index "doc"           { id, doc, i, page, heading, text }
//   vectors   key: doc                       { doc, dims, ids: Int32Array, data: Float32Array }
//   layout    key: 'current'                 Layout (typed arrays stored directly)
//   meta      key: 'meta'                    { nextId, isSample, model, dims, createdAt, layoutStale }
//
// Typed arrays are stored by structured clone, never JSON, so a 50,000
// passage corpus loads with five bulk getAll() calls.

const DB_NAME = 'corpus';
const DB_VERSION = 1;
const STORES = ['docs', 'passages', 'vectors', 'layout', 'meta'];
const DEFAULT_DIMS = 384;

const MAGIC = 'CORPUS01';
const FORMAT_VERSION = 1;

// Meta fields that are bookkeeping for this module only; never handed to the app or exported.
// layoutPrefix: since the layout was saved, passages were only appended, so it still fits the first layout.n.
const INTERNAL_META = ['layoutStale', 'layoutPrefix'];

const LITTLE_ENDIAN = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1;

const QUOTA_MESSAGE =
  'This device is out of storage for Corpus. Free up some space, or remove documents you no longer need, then try again.';
const NO_STORAGE_MESSAGE =
  "Corpus can't save on this device because browser storage is unavailable (private browsing can cause this). " +
  'Open Corpus in a normal window to keep your corpus between visits.';
const NOT_CORPUS_MESSAGE = "This isn't a Corpus file.";
const NEWER_MESSAGE = 'This Corpus file was made by a newer version of Corpus. Reload the app to update it, then try again.';

// Every connection this module has opened, so deleteEverything()/clear() can close
// them first (an open connection blocks indexedDB.deleteDatabase).
const openConnections = new Set();

/* ------------------------------------------------------------------ */
/* IndexedDB plumbing                                                   */
/* ------------------------------------------------------------------ */

function request(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function transactionDone(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error || new DOMException('The storage transaction was cancelled.', 'AbortError'));
  });
}

function isQuotaError(err) {
  if (!err) return false;
  if (err.name === 'QuotaExceededError' || err.name === 'NS_ERROR_DOM_QUOTA_REACHED' || err.code === 22) return true;
  // Firefox wraps the real cause in some paths.
  return Boolean(err.inner && isQuotaError(err.inner)) || Boolean(err.cause && err.cause !== err && isQuotaError(err.cause));
}

// Turn low-level storage failures into sentences a person can act on.
// Our own Errors (already written for people) pass through unchanged.
function explain(err) {
  if (isQuotaError(err)) {
    const e = new Error(QUOTA_MESSAGE, { cause: err });
    e.name = 'QuotaError';
    return e;
  }
  const isDom = typeof DOMException !== 'undefined' && err instanceof DOMException;
  if (err instanceof Error && !isDom) return err;
  const detail = (err && (err.message || err.name)) || 'unknown error';
  return new Error(`Corpus couldn't use this device's storage (${detail}). Reload the page and try again.`, { cause: err });
}

// Run `body(tx)` inside one transaction and resolve once it has committed.
// Awaiting requests inside `body` is safe: promise continuations run as
// microtasks, before the transaction auto-commits.
async function runTransaction(db, stores, mode, body) {
  let tx;
  try {
    tx = db.transaction(stores, mode);
  } catch (err) {
    throw explain(err);
  }
  const finished = transactionDone(tx);
  finished.catch(() => {}); // observed below; avoid an unhandled-rejection warning in the error path
  let result;
  try {
    result = await body(tx);
  } catch (err) {
    try { tx.abort(); } catch { /* already aborted */ }
    let abortError = null;
    try { await finished; } catch (e) { abortError = e; }
    // A quota failure surfaces as the transaction's error; prefer it over a generic request error.
    throw explain(isQuotaError(abortError) ? abortError : err);
  }
  try {
    await finished;
  } catch (err) {
    throw explain(err);
  }
  return result;
}

function openDatabase() {
  return new Promise((resolve, reject) => {
    let req;
    try {
      if (typeof indexedDB === 'undefined' || !indexedDB) throw new Error('indexedDB missing');
      req = indexedDB.open(DB_NAME, DB_VERSION);
    } catch (err) {
      reject(new Error(NO_STORAGE_MESSAGE, { cause: err }));
      return;
    }
    req.onupgradeneeded = () => {
      const db = req.result;
      const names = db.objectStoreNames;
      if (!names.contains('docs')) db.createObjectStore('docs', { keyPath: 'id' });
      if (!names.contains('passages')) {
        const passages = db.createObjectStore('passages', { keyPath: 'id' });
        passages.createIndex('doc', 'doc', { unique: false });
      }
      if (!names.contains('vectors')) db.createObjectStore('vectors', { keyPath: 'doc' });
      if (!names.contains('layout')) db.createObjectStore('layout');
      if (!names.contains('meta')) db.createObjectStore('meta');
    };
    req.onsuccess = () => {
      const db = req.result;
      openConnections.add(db);
      // Another tab (or deleteEverything) wants to delete/upgrade: step aside.
      db.onversionchange = () => {
        db.close();
        openConnections.delete(db);
      };
      db.onclose = () => openConnections.delete(db);
      resolve(db);
    };
    req.onerror = () => {
      const err = req.error;
      if (err && err.name === 'VersionError') {
        reject(new Error('The corpus on this device was saved by a newer version of Corpus. Reload the page to update the app.', { cause: err }));
      } else if (isQuotaError(err)) {
        reject(explain(err));
      } else {
        reject(new Error(NO_STORAGE_MESSAGE, { cause: err }));
      }
    };
    req.onblocked = () => {
      // Only possible during an upgrade while an older connection stays open elsewhere.
      reject(new Error('Corpus is open in another tab with an older version. Close the other tab, then reload this one.'));
    };
  });
}

function closeAllConnections() {
  for (const db of openConnections) {
    try { db.close(); } catch { /* already closed */ }
  }
  openConnections.clear();
}

function deleteDatabase() {
  closeAllConnections();
  return new Promise((resolve, reject) => {
    let req;
    try {
      if (typeof indexedDB === 'undefined' || !indexedDB) { resolve(); return; }
      req = indexedDB.deleteDatabase(DB_NAME);
    } catch (err) {
      reject(explain(err));
      return;
    }
    let blockedTimer = 0;
    req.onsuccess = () => { clearTimeout(blockedTimer); resolve(); };
    req.onerror = () => { clearTimeout(blockedTimer); reject(explain(req.error)); };
    req.onblocked = () => {
      // Other Corpus tabs close themselves via onversionchange; give them a moment.
      clearTimeout(blockedTimer);
      blockedTimer = setTimeout(() => {
        reject(new Error('Corpus is still open in another tab or window. Close it there, then try again.'));
      }, 5000);
    };
  });
}

/* ------------------------------------------------------------------ */
/* Small helpers                                                        */
/* ------------------------------------------------------------------ */

// Structured clone copies a view's whole underlying ArrayBuffer, so a subarray
// of a big buffer must be copied before it is stored or it drags the rest along.
function compact(typed) {
  if (typed.byteOffset === 0 && typed.byteLength === typed.buffer.byteLength) return typed;
  return typed.slice();
}

function asTyped(value, Type, name) {
  if (value instanceof Type) return value;
  if (ArrayBuffer.isView(value) || Array.isArray(value)) return Type.from(value);
  throw new Error(`Corpus can't save this layout: ${name} is missing.`);
}

function publicMeta(meta) {
  const out = { ...meta };
  for (const key of INTERNAL_META) delete out[key];
  return out;
}

function defaultMeta(dims = DEFAULT_DIMS) {
  return { nextId: 0, isSample: false, model: null, dims, createdAt: Date.now(), layoutStale: false, layoutPrefix: false };
}

function compareDocs(a, b) {
  return (a.addedAt || 0) - (b.addedAt || 0) || String(a.name).localeCompare(String(b.name));
}

function isLayoutShapeValid(layout) {
  if (!layout || typeof layout !== 'object') return false;
  const k = layout.k;
  return (
    Number.isInteger(layout.n) &&
    layout.xy instanceof Float32Array && layout.xy.length === 2 * layout.n &&
    layout.fine instanceof Int32Array && layout.fine.length === layout.n &&
    layout.coarse instanceof Int32Array && layout.coarse.length === layout.n &&
    Number.isInteger(k) && k >= 0 &&
    layout.knn instanceof Int32Array && layout.knn.length === layout.n * k &&
    Array.isArray(layout.clusters)
  );
}

// Group dense passages and their vector rows into one record per document.
function buildVectorRecords(docIds, passages, vectors, dims) {
  const counts = new Map(docIds.map((id) => [id, 0]));
  for (const p of passages) counts.set(p.doc, (counts.get(p.doc) || 0) + 1);
  const records = new Map();
  for (const [doc, count] of counts) {
    records.set(doc, { doc, dims, ids: new Int32Array(count), data: new Float32Array(count * dims), fill: 0 });
  }
  for (let r = 0; r < passages.length; r++) {
    const p = passages[r];
    const rec = records.get(p.doc);
    rec.ids[rec.fill] = p.id;
    rec.data.set(vectors.subarray(r * dims, (r + 1) * dims), rec.fill * dims);
    rec.fill++;
  }
  for (const rec of records.values()) delete rec.fill;
  return records;
}

function passageRecord(p, docId, id) {
  return {
    id,
    doc: docId,
    i: Number.isInteger(p.i) ? p.i : 0,
    page: Number.isInteger(p.page) ? p.page : null,
    heading: typeof p.heading === 'string' ? p.heading : '',
    text: String(p.text ?? ''),
  };
}

/* ------------------------------------------------------------------ */
/* Store                                                                */
/* ------------------------------------------------------------------ */

class Store {
  #db = null;

  async #conn() {
    if (this.#db && openConnections.has(this.#db)) return this.#db;
    this.#db = await openDatabase();
    return this.#db;
  }

  /**
   * Everything on this device, ready to render.
   * Passages come back re-densified: ids 0..n-1 in stored-id order, vectors in
   * the same row order. If removals left gaps, the renumbering is written back
   * so ids the app assigns next (meta.nextId === n) can never collide.
   * layout is null when none was saved, otherwise it carries `stale: true`
   * when it no longer matches the passages (documents added or removed since).
   */
  async load() {
    const db = await this.#conn();
    const [docsRaw, passagesRaw, vectorRecs, layoutRaw, metaRaw] = await runTransaction(db, STORES, 'readonly', (tx) =>
      Promise.all([
        request(tx.objectStore('docs').getAll()),
        request(tx.objectStore('passages').getAll()), // key order = id order
        request(tx.objectStore('vectors').getAll()),
        request(tx.objectStore('layout').get('current')),
        request(tx.objectStore('meta').get('meta')),
      ])
    );

    const firstDims = vectorRecs.find((r) => r && r.ids && r.ids.length)?.dims;
    const dims = Number.isInteger(metaRaw?.dims) && metaRaw.dims > 0 ? metaRaw.dims : firstDims || DEFAULT_DIMS;
    const meta = { ...defaultMeta(dims), ...(metaRaw || {}), dims };

    const docs = docsRaw.slice().sort(compareDocs);
    const docIds = new Set(docs.map((d) => d.id));

    // Where each stored passage id's vector lives: record + row.
    const source = new Map();
    for (const rec of vectorRecs) {
      if (!rec || rec.dims !== dims || !(rec.ids instanceof Int32Array) || !(rec.data instanceof Float32Array)) continue;
      if (rec.data.length !== rec.ids.length * dims) continue;
      for (let row = 0; row < rec.ids.length; row++) source.set(rec.ids[row], { rec, row });
    }

    const passages = [];
    const kept = [];
    let gaps = false;
    let dropped = 0;
    for (const p of passagesRaw) {
      if (!docIds.has(p.doc) || !source.has(p.id)) { dropped++; continue; }
      const id = passages.length;
      if (p.id !== id) gaps = true;
      kept.push(source.get(p.id));
      passages.push({ id, doc: p.doc, i: p.i, page: p.page ?? null, heading: p.heading || '', text: p.text });
    }

    const n = passages.length;
    const vectors = new Float32Array(n * dims);
    for (let r = 0; r < n; r++) {
      const { rec, row } = kept[r];
      vectors.set(rec.data.subarray(row * dims, (row + 1) * dims), r * dims);
    }

    // Keep each document's passageCount truthful.
    const counts = new Map();
    for (const p of passages) counts.set(p.doc, (counts.get(p.doc) || 0) + 1);
    let countsChanged = false;
    for (const d of docs) {
      const c = counts.get(d.id) || 0;
      if (d.passageCount !== c) { d.passageCount = c; countsChanged = true; }
    }

    // Orphans mean the stored layout's indices can't be trusted.
    if (dropped > 0) meta.layoutStale = true;
    const prefixOk = meta.layoutPrefix === true && !gaps && dropped === 0;
    if (meta.layoutPrefix && !prefixOk) meta.layoutPrefix = false;
    const needsRewrite = gaps || dropped > 0 || countsChanged || meta.nextId !== n;
    meta.nextId = n;

    if (needsRewrite) {
      const records = buildVectorRecords(docs.map((d) => d.id), passages, vectors, dims);
      await runTransaction(db, ['docs', 'passages', 'vectors', 'meta'], 'readwrite', (tx) => {
        const docStore = tx.objectStore('docs');
        const passageStore = tx.objectStore('passages');
        const vectorStore = tx.objectStore('vectors');
        if (countsChanged) for (const d of docs) docStore.put(d);
        if (gaps || dropped > 0) {
          passageStore.clear();
          for (const p of passages) passageStore.put(p);
          vectorStore.clear();
          for (const rec of records.values()) vectorStore.put(rec);
        }
        tx.objectStore('meta').put(meta, 'meta');
      });
    }

    let layout = null;
    if (layoutRaw && isLayoutShapeValid(layoutRaw)) {
      // Passages only appended since the save: the layout still fits the first layoutRaw.n, and the app places the rest.
      const prefix = prefixOk && layoutRaw.n <= n;
      const stale = !prefix && (Boolean(meta.layoutStale) || layoutRaw.n !== n);
      layout = { ...layoutRaw, stale };
    }

    return { docs, passages, vectors, layout, meta: publicMeta(meta) };
  }

  /**
   * Save one document with its passages and their vector rows in a single
   * transaction, so a crash never leaves a half-saved document.
   * passages[r].id must be the dense global index the app assigned; vectors
   * holds passages.length rows of meta.dims floats, in the same order.
   */
  async addDocument(doc, passages, vectors) {
    if (!doc || typeof doc.id !== 'string' || !doc.id) throw new Error("Corpus can't save a document without an id.");
    passages = passages || [];
    vectors = vectors || new Float32Array(0);
    if (!(vectors instanceof Float32Array)) vectors = Float32Array.from(vectors);
    const db = await this.#conn();

    await runTransaction(db, STORES, 'readwrite', async (tx) => {
      const metaStore = tx.objectStore('meta');
      const passageStore = tx.objectStore('passages');
      const vectorStore = tx.objectStore('vectors');
      const stored = await request(metaStore.get('meta'));
      const dims = Number.isInteger(stored?.dims) && stored.dims > 0
        ? stored.dims
        : passages.length ? vectors.length / passages.length : DEFAULT_DIMS;
      if (!Number.isInteger(dims) || vectors.length !== passages.length * dims) {
        throw new Error(`Corpus can't save "${doc.name || doc.id}": its passages and vectors don't line up.`);
      }

      // Re-adding a document replaces it rather than leaving stale passages behind.
      const previous = await request(vectorStore.get(doc.id));
      if (previous && previous.ids) for (const id of previous.ids) passageStore.delete(id);
      const strays = await request(passageStore.index('doc').getAllKeys(doc.id));
      for (const id of strays) passageStore.delete(id);

      const ids = new Int32Array(passages.length);
      let maxId = -1;
      for (let r = 0; r < passages.length; r++) {
        const p = passages[r];
        if (!Number.isInteger(p.id) || p.id < 0) throw new Error(`Corpus can't save "${doc.name || doc.id}": a passage has no id.`);
        ids[r] = p.id;
        if (p.id > maxId) maxId = p.id;
        passageStore.put(passageRecord(p, doc.id, p.id));
      }
      vectorStore.put({ doc: doc.id, dims, ids, data: compact(vectors) });
      tx.objectStore('docs').put({ ...doc, passageCount: passages.length });

      const meta = { ...defaultMeta(dims), ...(stored || {}), dims };
      meta.nextId = Math.max(meta.nextId || 0, maxId + 1);
      // The saved layout doesn't cover this document until the app saves a new one.
      meta.layoutStale = true;
      // Replacing passages (not only appending) means the layout no longer fits a prefix.
      if ((previous && previous.ids && previous.ids.length) || strays.length) meta.layoutPrefix = false;
      metaStore.put(meta, 'meta');
    });
  }

  /** Remove a document, its passages and vectors; the saved layout becomes stale. */
  async removeDocument(docId) {
    const db = await this.#conn();
    await runTransaction(db, STORES, 'readwrite', async (tx) => {
      const passageStore = tx.objectStore('passages');
      const vectorStore = tx.objectStore('vectors');
      const metaStore = tx.objectStore('meta');
      const [rec, keys, stored] = await Promise.all([
        request(vectorStore.get(docId)),
        request(passageStore.index('doc').getAllKeys(docId)),
        request(metaStore.get('meta')),
      ]);
      const ids = new Set(keys);
      if (rec && rec.ids) for (const id of rec.ids) ids.add(id);
      for (const id of ids) passageStore.delete(id);
      vectorStore.delete(docId);
      tx.objectStore('docs').delete(docId);
      metaStore.put({ ...defaultMeta(), ...(stored || {}), layoutStale: true, layoutPrefix: false }, 'meta');
    });
  }

  /** Save the current layout. It must cover exactly the passages currently stored, in order. */
  async saveLayout(layout) {
    if (!layout || !Number.isInteger(layout.n)) throw new Error("Corpus can't save an empty layout.");
    const record = {
      n: layout.n,
      xy: compact(asTyped(layout.xy, Float32Array, 'positions')),
      fine: compact(asTyped(layout.fine, Int32Array, 'places')),
      coarse: compact(asTyped(layout.coarse, Int32Array, 'regions')),
      knn: compact(asTyped(layout.knn, Int32Array, 'neighbours')),
      k: layout.k,
      clusters: Array.isArray(layout.clusters) ? layout.clusters : [],
      full: layout.full !== false,
      version: layout.version || 1,
      savedAt: Date.now(),
    };
    if (!isLayoutShapeValid(record)) throw new Error("Corpus can't save this layout: its arrays don't match its size.");
    const db = await this.#conn();
    await runTransaction(db, ['layout', 'meta'], 'readwrite', async (tx) => {
      const metaStore = tx.objectStore('meta');
      const stored = await request(metaStore.get('meta'));
      tx.objectStore('layout').put(record, 'current');
      metaStore.put({ ...defaultMeta(), ...(stored || {}), layoutStale: false, layoutPrefix: true }, 'meta');
    });
  }

  /** Current meta: { nextId, isSample, model, dims, createdAt, ...anything the app set }. */
  async getMeta() {
    const db = await this.#conn();
    const stored = await runTransaction(db, ['meta'], 'readonly', (tx) => request(tx.objectStore('meta').get('meta')));
    return publicMeta({ ...defaultMeta(stored?.dims || DEFAULT_DIMS), ...(stored || {}) });
  }

  /** Merge `patch` into meta and return the result. */
  async setMeta(patch = {}) {
    const db = await this.#conn();
    const clean = { ...patch };
    for (const key of INTERNAL_META) delete clean[key];
    const merged = await runTransaction(db, ['meta'], 'readwrite', async (tx) => {
      const metaStore = tx.objectStore('meta');
      const stored = await request(metaStore.get('meta'));
      const next = { ...defaultMeta(stored?.dims || DEFAULT_DIMS), ...(stored || {}), ...clean };
      metaStore.put(next, 'meta');
      return next;
    });
    return publicMeta(merged);
  }

  async hasDocument(docId) {
    const db = await this.#conn();
    const count = await runTransaction(db, ['docs'], 'readonly', (tx) => request(tx.objectStore('docs').count(docId)));
    return count > 0;
  }

  /**
   * Replace everything with a whole corpus (from importCorpus(), or the
   * example) in one transaction. passages are taken as dense, ids 0..n-1.
   */
  async replaceAll({ docs, passages, vectors, layout = null, meta = {} }) {
    docs = docs || [];
    passages = passages || [];
    const n = passages.length;
    const dims = Number.isInteger(meta.dims) && meta.dims > 0 ? meta.dims : n ? vectors.length / n : DEFAULT_DIMS;
    if (!(vectors instanceof Float32Array) || !Number.isInteger(dims) || vectors.length !== n * dims) {
      throw new Error("Corpus can't save this corpus: its passages and vectors don't line up.");
    }
    const docIdSet = new Set(docs.map((d) => d.id));
    const dense = passages.map((p, r) => {
      if (!docIdSet.has(p.doc)) throw new Error("Corpus can't save this corpus: a passage belongs to a missing document.");
      return passageRecord(p, p.doc, r);
    });
    const counts = new Map();
    for (const p of dense) counts.set(p.doc, (counts.get(p.doc) || 0) + 1);
    const records = buildVectorRecords(docs.map((d) => d.id), dense, vectors, dims);

    let layoutRecord = null;
    if (layout && !layout.stale && layout.n === n) {
      layoutRecord = {
        n,
        xy: compact(asTyped(layout.xy, Float32Array, 'positions')),
        fine: compact(asTyped(layout.fine, Int32Array, 'places')),
        coarse: compact(asTyped(layout.coarse, Int32Array, 'regions')),
        knn: compact(asTyped(layout.knn, Int32Array, 'neighbours')),
        k: layout.k,
        clusters: Array.isArray(layout.clusters) ? layout.clusters : [],
        full: layout.full !== false,
        version: layout.version || 1,
        savedAt: Date.now(),
      };
      if (!isLayoutShapeValid(layoutRecord)) layoutRecord = null;
    }

    const clean = { ...meta };
    for (const key of INTERNAL_META) delete clean[key];
    const nextMeta = { ...defaultMeta(dims), ...clean, dims, nextId: n, layoutStale: !layoutRecord, layoutPrefix: !!layoutRecord };

    const db = await this.#conn();
    await runTransaction(db, STORES, 'readwrite', (tx) => {
      for (const name of STORES) tx.objectStore(name).clear();
      const docStore = tx.objectStore('docs');
      for (const d of docs) docStore.put({ ...d, passageCount: counts.get(d.id) || 0 });
      const passageStore = tx.objectStore('passages');
      for (const p of dense) passageStore.put(p);
      const vectorStore = tx.objectStore('vectors');
      for (const rec of records.values()) vectorStore.put(rec);
      if (layoutRecord) tx.objectStore('layout').put(layoutRecord, 'current');
      tx.objectStore('meta').put(nextMeta, 'meta');
    });
  }

  /** Delete the whole database. The store stays usable and reopens an empty one on next use. */
  async clear() {
    this.#db = null;
    await deleteDatabase();
  }

  close() {
    if (this.#db) {
      try { this.#db.close(); } catch { /* already closed */ }
      openConnections.delete(this.#db);
      this.#db = null;
    }
  }
}

export async function openStore() {
  const store = new Store();
  // Open eagerly so "storage unavailable" surfaces at boot, not on first save.
  await store.getMeta();
  return store;
}

/* ------------------------------------------------------------------ */
/* Storage housekeeping                                                 */
/* ------------------------------------------------------------------ */

/**
 * Delete everything Corpus keeps on this device: the IndexedDB database,
 * localStorage keys starting with "corpus.", and the downloaded model
 * (Cache Storage caches whose name starts with "transformers").
 * The service worker's app-shell cache ("corpus-v…") is deliberately kept:
 * it holds only the app's own code and fonts, no user data, and removing it
 * would stop Corpus opening offline.
 */
export async function deleteEverything() {
  await deleteDatabase();
  try {
    const keys = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && key.startsWith('corpus.')) keys.push(key);
    }
    for (const key of keys) localStorage.removeItem(key);
  } catch {
    /* localStorage unavailable: nothing stored there */
  }
  if (typeof caches !== 'undefined') {
    let names = [];
    try {
      names = await caches.keys();
    } catch {
      // Cache Storage refused (insecure context, some private modes): the model can't have been cached there either.
    }
    const results = await Promise.allSettled(
      names.filter((name) => name.startsWith('transformers')).map((name) => caches.delete(name)),
    );
    if (results.some((r) => r.status === 'rejected')) {
      throw new Error(
        "Corpus deleted your documents but couldn't remove the downloaded reading model. Clear this site's data in your browser settings to remove it.",
      );
    }
  }
}

/** { usage, quota } in bytes, or null when the browser doesn't say. */
export async function storageEstimate() {
  try {
    if (!navigator.storage?.estimate) return null;
    const { usage = 0, quota = 0 } = await navigator.storage.estimate();
    return { usage, quota };
  } catch {
    return null;
  }
}

/**
 * Ask the browser not to evict Corpus's data under storage pressure.
 * Firefox may show a prompt, so call this from a user action. Resolves to whether storage is persistent.
 */
export async function requestPersistentStorage() {
  try {
    if (!navigator.storage?.persist) return false;
    if (await navigator.storage.persisted()) return true;
    return await navigator.storage.persist();
  } catch {
    return false;
  }
}

/* ------------------------------------------------------------------ */
/* One-file export / import                                             */
/* ------------------------------------------------------------------ */
//
// File layout before gzip (all integers little-endian):
//   bytes 0..7    ASCII "CORPUS01"
//   bytes 8..11   uint32 header length H
//   bytes 12..    H bytes of UTF-8 JSON header
//   padding       zero bytes up to the next multiple of 4  -> body start B = ceil((12 + H) / 4) * 4
//   body          binary sections; header.sections.<name> = [offset, byteLength], offset relative to B
//                 (header.sectionsBase === 'file' means offsets are from byte 0 instead).
// Sections: vectors Float32 n*dims, xy Float32 2n, fine Int32 n, coarse Int32 n, knn Int32 n*k.
// The whole thing is then gzipped. Import also accepts an un-gzipped file.

function damaged(detail) {
  return new Error(`This Corpus file is damaged or incomplete${detail ? `: ${detail}` : ''}. Export it again from the original device.`);
}

function sectionBytes(typed) {
  if (LITTLE_ENDIAN) return new Uint8Array(typed.buffer, typed.byteOffset, typed.byteLength);
  const out = new Uint8Array(typed.byteLength);
  const view = new DataView(out.buffer);
  const isFloat = typed instanceof Float32Array;
  for (let i = 0; i < typed.length; i++) {
    if (isFloat) view.setFloat32(i * 4, typed[i], true);
    else view.setInt32(i * 4, typed[i], true);
  }
  return out;
}

function readSection(bytes, base, spec, name, Type, count) {
  if (!Array.isArray(spec) || spec.length !== 2) throw damaged(`the ${name} section is missing`);
  const [offset, byteLength] = spec;
  if (!Number.isInteger(offset) || offset < 0 || byteLength !== count * 4) throw damaged(`the ${name} section has the wrong size`);
  const start = base + offset;
  if (start + byteLength > bytes.length) throw damaged(`the ${name} section is cut short`);
  const out = new Type(count);
  if (LITTLE_ENDIAN) {
    // Copy into a fresh, aligned buffer (the source offset may not be 4-byte aligned).
    new Uint8Array(out.buffer).set(bytes.subarray(start, start + byteLength));
  } else {
    const view = new DataView(bytes.buffer, bytes.byteOffset + start, byteLength);
    const isFloat = Type === Float32Array;
    for (let i = 0; i < count; i++) out[i] = isFloat ? view.getFloat32(i * 4, true) : view.getInt32(i * 4, true);
  }
  return out;
}

async function toBytes(input) {
  if (input instanceof Uint8Array) return input;
  if (input instanceof ArrayBuffer) return new Uint8Array(input);
  if (ArrayBuffer.isView(input)) return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  if (input && typeof input.arrayBuffer === 'function') return new Uint8Array(await input.arrayBuffer());
  throw new Error(NOT_CORPUS_MESSAGE);
}

function ascii(bytes, start, length) {
  let s = '';
  for (let i = start; i < start + length && i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return s;
}

/**
 * Pack a corpus into one gzipped ".corpus" file.
 * passages must be in dense order, aligned with the rows of vectors.
 * The layout is included only when it is current (not stale, same n).
 */
export async function exportCorpus({ docs, passages, vectors, layout = null, meta = {} }) {
  if (typeof CompressionStream === 'undefined') {
    throw new Error("This browser can't compress files, so it can't export a corpus. Update it and try again.");
  }
  docs = docs || [];
  passages = passages || [];
  const n = passages.length;
  if (!(vectors instanceof Float32Array)) vectors = Float32Array.from(vectors || []);
  const dims = Number.isInteger(meta.dims) && meta.dims > 0 ? meta.dims : n ? vectors.length / n : DEFAULT_DIMS;
  if (!Number.isInteger(dims) || vectors.length !== n * dims) {
    throw new Error("Corpus can't export this corpus: its passages and vectors don't line up. Re-map it and try again.");
  }

  const docIndex = new Map(docs.map((d, i) => [d.id, i]));
  const counts = new Int32Array(docs.length);
  const rows = new Array(n);
  for (let r = 0; r < n; r++) {
    const p = passages[r];
    const d = docIndex.get(p.doc);
    if (d === undefined) throw new Error("Corpus can't export this corpus: a passage belongs to a document that isn't in it.");
    counts[d]++;
    rows[r] = [d, Number.isInteger(p.i) ? p.i : 0, Number.isInteger(p.page) ? p.page : null, p.heading || '', String(p.text ?? '')];
  }

  const sections = {};
  const parts = [];
  let offset = 0;
  const addSection = (name, typed) => {
    const bytes = sectionBytes(typed);
    sections[name] = [offset, bytes.byteLength];
    parts.push(bytes);
    offset += bytes.byteLength; // every section is a whole number of 4-byte values, so alignment holds
  };
  addSection('vectors', vectors);

  let layoutHeader = null;
  const useLayout =
    layout && !layout.stale && layout.n === n &&
    layout.xy && layout.xy.length === 2 * n &&
    layout.fine && layout.fine.length === n &&
    layout.coarse && layout.coarse.length === n &&
    Number.isInteger(layout.k) && layout.knn && layout.knn.length === n * layout.k;
  if (useLayout) {
    addSection('xy', asTyped(layout.xy, Float32Array, 'positions'));
    addSection('fine', asTyped(layout.fine, Int32Array, 'places'));
    addSection('coarse', asTyped(layout.coarse, Int32Array, 'regions'));
    addSection('knn', asTyped(layout.knn, Int32Array, 'neighbours'));
    layoutHeader = { n, k: layout.k, full: layout.full !== false, clusters: Array.isArray(layout.clusters) ? layout.clusters : [] };
  }

  const cleanMeta = publicMeta(meta || {});
  const header = {
    format: 'corpus',
    version: FORMAT_VERSION,
    model: cleanMeta.model ?? null,
    dims,
    exportedAt: Date.now(),
    meta: cleanMeta,
    docs: docs.map((d, i) => ({ ...d, passageCount: counts[i] })),
    passages: rows,
    layout: layoutHeader,
    sectionsBase: 'body',
    sections,
  };

  const headerBytes = new TextEncoder().encode(JSON.stringify(header));
  const prefix = new Uint8Array(12);
  for (let i = 0; i < 8; i++) prefix[i] = MAGIC.charCodeAt(i);
  new DataView(prefix.buffer).setUint32(8, headerBytes.byteLength, true);
  const padding = new Uint8Array((4 - ((12 + headerBytes.byteLength) % 4)) % 4);

  const raw = new Blob([prefix, headerBytes, padding, ...parts]);
  const gz = await new Response(raw.stream().pipeThrough(new CompressionStream('gzip'))).blob();
  return new Blob([gz], { type: 'application/octet-stream' });
}

const DOC_TYPES = new Set(['pdf', 'md', 'txt', 'docx']);
const DOC_STATUSES = new Set(['ok', 'scan', 'empty', 'error']);

function finiteOr(value, fallback) {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function normaliseDoc(raw, index, fallbackTime) {
  if (!raw || typeof raw !== 'object' || typeof raw.id !== 'string' || !raw.id) throw damaged(`document ${index + 1} has no id`);
  const str = (v) => (typeof v === 'string' ? v : '');
  const name = str(raw.name) || str(raw.path) || `Document ${index + 1}`;
  return {
    ...raw,
    id: raw.id,
    name,
    path: str(raw.path) || name,
    type: DOC_TYPES.has(raw.type) ? raw.type : 'txt',
    size: finiteOr(raw.size, 0),
    mtime: finiteOr(raw.mtime, 0),
    date: typeof raw.date === 'number' && Number.isFinite(raw.date) ? raw.date : null,
    title: str(raw.title) || name.replace(/\.[^.]+$/, ''),
    author: str(raw.author),
    pages: Number.isInteger(raw.pages) && raw.pages >= 0 ? raw.pages : null,
    status: DOC_STATUSES.has(raw.status) ? raw.status : 'ok',
    note: str(raw.note),
    passageCount: 0,
    addedAt: finiteOr(raw.addedAt, fallbackTime),
  };
}

function normaliseCluster(raw, index, count) {
  if (!raw || typeof raw !== 'object') throw damaged(`map region ${index + 1} is unreadable`);
  const num = (v) => finiteOr(v, 0);
  const parent = raw.parent === null || raw.parent === undefined ? null : raw.parent;
  if (parent !== null && !(Number.isInteger(parent) && parent >= 0 && parent < count)) throw damaged(`map region ${index + 1} has a bad parent`);
  return {
    ...raw,
    id: raw.id ?? index,
    level: raw.level === 1 ? 1 : 0,
    parent,
    label: typeof raw.label === 'string' ? raw.label : '',
    terms: Array.isArray(raw.terms) ? raw.terms.filter((t) => typeof t === 'string') : [],
    x: num(raw.x),
    y: num(raw.y),
    size: num(raw.size),
    radius: num(raw.radius),
  };
}

/**
 * Read a ".corpus" file. Validates everything and returns the same shape as
 * Store.load(): { docs, passages (ids 0..n-1), vectors, layout|null, meta }.
 * Nothing is written to storage; pass the result to Store.replaceAll().
 * Options: expectDims (default 384) and expectModel (model id, or null to accept any).
 */
export async function importCorpus(fileOrBlob, { expectDims = DEFAULT_DIMS, expectModel = null } = {}) {
  let bytes = await toBytes(fileOrBlob);
  if (bytes.length < 2) throw new Error(NOT_CORPUS_MESSAGE);

  if (bytes[0] === 0x1f && bytes[1] === 0x8b) {
    if (typeof DecompressionStream === 'undefined') {
      throw new Error("This browser can't decompress files, so it can't open a Corpus file. Update it and try again.");
    }
    try {
      const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
      bytes = new Uint8Array(await new Response(stream).arrayBuffer());
    } catch {
      throw damaged('');
    }
  }

  if (bytes.length < 12) throw new Error(NOT_CORPUS_MESSAGE);
  const magic = ascii(bytes, 0, 8);
  if (magic !== MAGIC) {
    const later = /^CORPUS(\d\d)$/.exec(magic);
    if (later && Number(later[1]) > FORMAT_VERSION) throw new Error(NEWER_MESSAGE);
    throw new Error(NOT_CORPUS_MESSAGE);
  }

  const headerLength = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(8, true);
  if (12 + headerLength > bytes.length) throw damaged('the file is cut short');
  let header;
  try {
    header = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(12, 12 + headerLength)));
  } catch {
    throw damaged('its description is unreadable');
  }
  if (!header || typeof header !== 'object' || header.format !== 'corpus') throw new Error(NOT_CORPUS_MESSAGE);
  if (header.version !== FORMAT_VERSION) {
    if (Number.isInteger(header.version) && header.version > FORMAT_VERSION) throw new Error(NEWER_MESSAGE);
    throw new Error(NOT_CORPUS_MESSAGE);
  }

  const dims = header.dims;
  if (!Number.isInteger(dims) || dims <= 0) throw damaged('it has no vector size');
  if (expectDims && dims !== expectDims) {
    throw new Error(`This Corpus file was made with a different reading model (${dims}-dimensional vectors, not ${expectDims}), so this app can't use it.`);
  }
  const model = typeof header.model === 'string' ? header.model : (typeof header.meta?.model === 'string' ? header.meta.model : null);
  if (expectModel && model && model !== expectModel) {
    throw new Error(`This Corpus file was made with a different reading model (${model}), so this app can't use it.`);
  }
  if (!Array.isArray(header.docs)) throw damaged('its document list is missing');
  if (!Array.isArray(header.passages)) throw damaged('its passage list is missing');
  if (!header.sections || typeof header.sections !== 'object') throw damaged('its data sections are missing');

  const exportedAt = finiteOr(header.exportedAt, Date.now());

  // Documents
  const docs = header.docs.map((d, i) => normaliseDoc(d, i, exportedAt));
  const seen = new Set();
  for (const d of docs) {
    if (seen.has(d.id)) throw damaged('a document appears twice');
    seen.add(d.id);
  }

  // Passages
  const n = header.passages.length;
  const passages = new Array(n);
  for (let r = 0; r < n; r++) {
    const row = header.passages[r];
    if (!Array.isArray(row) || row.length < 5) throw damaged(`passage ${r + 1} is unreadable`);
    const [d, i, page, heading, text] = row;
    if (!Number.isInteger(d) || d < 0 || d >= docs.length) throw damaged(`passage ${r + 1} points at a missing document`);
    if (!Number.isInteger(i) || i < 0) throw damaged(`passage ${r + 1} has no position`);
    if (page !== null && !(Number.isInteger(page) && page >= 0)) throw damaged(`passage ${r + 1} has a bad page number`);
    if (heading !== null && typeof heading !== 'string') throw damaged(`passage ${r + 1} has a bad heading`);
    if (typeof text !== 'string') throw damaged(`passage ${r + 1} has no text`);
    docs[d].passageCount++;
    passages[r] = { id: r, doc: docs[d].id, i, page, heading: heading || '', text };
  }

  // Binary sections
  const base = header.sectionsBase === 'file' ? 0 : Math.ceil((12 + headerLength) / 4) * 4;
  const sections = header.sections;
  const vectors = readSection(bytes, base, sections.vectors, 'vectors', Float32Array, n * dims);
  for (let j = 0; j < vectors.length; j++) {
    if (!Number.isFinite(vectors[j])) throw damaged('some vectors are not numbers');
  }

  // Layout (optional: without one the app simply re-maps)
  let layout = null;
  const lh = header.layout;
  if (lh && sections.xy) {
    if (lh.n !== n) throw damaged("the map doesn't match the passages");
    const k = lh.k;
    if (!Number.isInteger(k) || k < 0 || k > 1024) throw damaged('the map has a bad neighbour count');
    if (!Array.isArray(lh.clusters)) throw damaged('the map regions are missing');
    const clusters = lh.clusters.map((c, i, all) => normaliseCluster(c, i, all.length));
    const xy = readSection(bytes, base, sections.xy, 'positions', Float32Array, 2 * n);
    const fine = readSection(bytes, base, sections.fine, 'places', Int32Array, n);
    const coarse = readSection(bytes, base, sections.coarse, 'regions', Int32Array, n);
    const knn = readSection(bytes, base, sections.knn, 'neighbours', Int32Array, n * k);
    for (let j = 0; j < xy.length; j++) if (!Number.isFinite(xy[j])) throw damaged('some map positions are not numbers');
    const nc = clusters.length;
    for (let j = 0; j < n; j++) {
      if (fine[j] < -1 || fine[j] >= nc || coarse[j] < -1 || coarse[j] >= nc) throw damaged('some passages point at missing map regions');
    }
    for (let j = 0; j < knn.length; j++) if (knn[j] < -1 || knn[j] >= n) throw damaged('some neighbour links point nowhere');
    layout = { n, xy, fine, coarse, clusters, knn, k, full: lh.full !== false, version: 1, stale: false };
  }

  const rawMeta = header.meta && typeof header.meta === 'object' && !Array.isArray(header.meta) ? header.meta : {};
  const meta = publicMeta({
    ...rawMeta,
    nextId: n,
    isSample: Boolean(rawMeta.isSample),
    model,
    dims,
    createdAt: finiteOr(rawMeta.createdAt, exportedAt),
  });

  return { docs, passages, vectors, layout, meta };
}
