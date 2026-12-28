// On-device storage: fetched areas, height corrections and added boxes live in IndexedDB.
// Nothing leaves the device.

const DB = 'daylight', VER = 1;
let dbp = null;

function open() {
  if (dbp) return dbp;
  dbp = new Promise((resolve, reject) => {
    if (!('indexedDB' in self)) return reject(new Error('no IndexedDB'));
    const r = indexedDB.open(DB, VER);
    r.onupgradeneeded = () => {
      const db = r.result;
      if (!db.objectStoreNames.contains('areas')) db.createObjectStore('areas', { keyPath: 'key' });
      if (!db.objectStoreNames.contains('heights')) db.createObjectStore('heights', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('boxes')) db.createObjectStore('boxes', { keyPath: 'id' });
    };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
  return dbp;
}

async function tx(store, mode, fn) {
  try {
    const db = await open();
    return await new Promise((resolve, reject) => {
      const t = db.transaction(store, mode), s = t.objectStore(store);
      const req = fn(s);
      t.oncomplete = () => resolve(req && 'result' in req ? req.result : undefined);
      t.onerror = () => reject(t.error);
    });
  } catch { return mode === 'readonly' ? undefined : false; }
}

export const getAll = store => tx(store, 'readonly', s => s.getAll()).then(v => v || []);
export const get = (store, key) => tx(store, 'readonly', s => s.get(key));
export const put = (store, value) => tx(store, 'readwrite', s => s.put(value));
export const del = (store, key) => tx(store, 'readwrite', s => s.delete(key));

export const areaKey = (lat, lon, r) => `${lat.toFixed(4)},${lon.toFixed(4)},${Math.round(r)}`;

// Small settings in localStorage.
export const pref = {
  get(k, d) { try { const v = localStorage.getItem('daylight.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('daylight.' + k, JSON.stringify(v)); } catch {} },
};
