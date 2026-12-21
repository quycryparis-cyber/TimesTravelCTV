/* TimesTravelCTV v6.0 | Persistent IndexedDB CacheStore (times_ctv_db_v1) with Incognito RAM fallback & LRU eviction. */
export const CACHE_SCHEMA_VERSION = 9;
const DB_NAME = 'times_ctv_db_v1';
const DB_VERSION = 2;
const MAX_HOTEL_RECORDS = 400;
const LRU_PRUNE_COUNT = 50;

export class MemoryCacheStore {
  constructor() {
    this.isMemoryFallback = true;
    this.stores = { meta: new Map(), hotels: new Map(), media: new Map(), public: new Map() };
  }
  async get(storeName, key) {
    const rec = this.stores[storeName]?.get(String(key)) || null;
    if (!rec) return null;
    if (!rec.schemaVersion || rec.schemaVersion < CACHE_SCHEMA_VERSION) {
      this.stores[storeName].delete(String(key));
      return null;
    }
    rec.lastAccessedAt = Date.now();
    return rec;
  }
  async put(storeName, record) {
    const m = this.stores[storeName];
    if (!m || !record) return;
    const k = String(record.id ?? record.key ?? '');
    if (!k) return;
    m.set(k, { ...record, schemaVersion: record.schemaVersion ?? CACHE_SCHEMA_VERSION, lastAccessedAt: Date.now() });
    if (storeName === 'hotels' && m.size > MAX_HOTEL_RECORDS) {
      const oldest = [...m.entries()].sort((a, b) => (a[1].lastAccessedAt || 0) - (b[1].lastAccessedAt || 0)).slice(0, LRU_PRUNE_COUNT);
      for (const [ok] of oldest) m.delete(ok);
    }
  }
  async getMany(storeName, keys) {
    const out = new Map();
    for (const k of (keys || [])) {
      const v = await this.get(storeName, k);
      if (v) out.set(String(k), v);
    }
    return out;
  }
  async del(storeName, key) {
    this.stores[storeName]?.delete(String(key));
  }
  async clearAll() {
    for (const m of Object.values(this.stores)) m.clear();
  }
}

export class IndexedDbCacheStore {
  constructor({ idbFactory = null, timeoutMs = 800 } = {}) {
    this._idb = idbFactory || (typeof globalThis !== 'undefined' ? globalThis.indexedDB : null);
    this._timeoutMs = timeoutMs;
    this._fallback = new MemoryCacheStore();
    this._dbPromise = null;
    this.isMemoryFallback = false;
  }

  _openDb() {
    if (this.isMemoryFallback) return Promise.resolve(null);
    if (this._dbPromise) return this._dbPromise;
    if (!this._idb || typeof this._idb.open !== 'function') {
      this.isMemoryFallback = true;
      return Promise.resolve(null);
    }
    this._dbPromise = new Promise((resolve) => {
      let settled = false;
      const done = (db) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (!db) this.isMemoryFallback = true;
        resolve(db);
      };
      const timer = setTimeout(() => done(null), this._timeoutMs);
      try {
        const req = this._idb.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta', { keyPath: 'key' });
          if (!db.objectStoreNames.contains('hotels')) {
            const hs = db.createObjectStore('hotels', { keyPath: 'id' });
            hs.createIndex('by_accessed', 'lastAccessedAt', { unique: false });
          }
          if (!db.objectStoreNames.contains('media')) {
            const ms = db.createObjectStore('media', { keyPath: 'id' });
            ms.createIndex('by_accessed', 'lastAccessedAt', { unique: false });
          }
          if (!db.objectStoreNames.contains('public')) {
            db.createObjectStore('public', { keyPath: 'key' });
          }
        };
        req.onsuccess = () => {
          const db = req.result;
          if (db) {
            db.onversionchange = () => {
              try { db.close(); } catch (_) {}
              this._dbPromise = null;
            };
          }
          done(db);
        };
        req.onerror = () => done(null);
        req.onblocked = () => done(null);
      } catch (_) {
        done(null);
      }
    });
    return this._dbPromise;
  }

  async get(storeName, key) {
    const db = await this._openDb();
    if (!db) return this._fallback.get(storeName, key);
    try {
      const rec = await new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, 'readonly');
        const req = tx.objectStore(storeName).get(String(key));
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => reject(req.error);
      });
      if (!rec) return null;
      if (!rec.schemaVersion || rec.schemaVersion < CACHE_SCHEMA_VERSION) {
        this.del(storeName, key).catch(() => {});
        return null;
      }
      return rec;
    } catch (_) {
      return this._fallback.get(storeName, key);
    }
  }

  async getMany(storeName, keys) {
    const out = new Map();
    const list = [...new Set((keys || []).map(String).filter(Boolean))];
    if (!list.length) return out;
    const db = await this._openDb();
    if (!db) return this._fallback.getMany(storeName, list);
    try {
      await new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, 'readonly');
        const st = tx.objectStore(storeName);
        const staleKeys = [];
        for (const k of list) {
          const req = st.get(k);
          req.onsuccess = () => {
            const rec = req.result;
            if (rec && rec.schemaVersion >= CACHE_SCHEMA_VERSION) {
              out.set(k, rec);
            } else if (rec) {
              staleKeys.push(k);
            }
          };
        }
        tx.oncomplete = () => {
          for (const sk of staleKeys) this.del(storeName, sk).catch(() => {});
          resolve();
        };
        tx.onerror = () => reject(tx.error);
      });
      return out;
    } catch (_) {
      return this._fallback.getMany(storeName, list);
    }
  }

  async _pruneLru(db, storeName) {
    try {
      const count = await new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, 'readonly');
        const req = tx.objectStore(storeName).count();
        req.onsuccess = () => resolve(Number(req.result) || 0);
        req.onerror = () => reject(req.error);
      });
      if (count <= MAX_HOTEL_RECORDS) return;
      await new Promise((resolve) => {
        const tx = db.transaction(storeName, 'readwrite');
        const idx = tx.objectStore(storeName).index('by_accessed');
        let removed = 0;
        const curReq = idx.openCursor();
        curReq.onsuccess = () => {
          const cursor = curReq.result;
          if (!cursor || removed >= LRU_PRUNE_COUNT) return;
          cursor.delete();
          removed++;
          cursor.continue();
        };
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      });
    } catch (_) {}
  }

  async put(storeName, record) {
    if (!record) return;
    const stamped = {
      ...record,
      schemaVersion: record.schemaVersion ?? CACHE_SCHEMA_VERSION,
      lastAccessedAt: Date.now()
    };
    const db = await this._openDb();
    if (!db) return this._fallback.put(storeName, stamped);
    try {
      await new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, 'readwrite');
        tx.objectStore(storeName).put(stamped);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      if (storeName === 'hotels') this._pruneLru(db, 'hotels').catch(() => {});
    } catch (err) {
      if (err && err.name === 'QuotaExceededError') {
        await this._pruneLru(db, 'hotels');
      }
      await this._fallback.put(storeName, stamped);
    }
  }

  async del(storeName, key) {
    const db = await this._openDb();
    if (!db) return this._fallback.del(storeName, key);
    try {
      await new Promise((resolve) => {
        const tx = db.transaction(storeName, 'readwrite');
        tx.objectStore(storeName).delete(String(key));
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      });
    } catch (_) {
      await this._fallback.del(storeName, key);
    }
  }

  async clearAll() {
    await this._fallback.clearAll();
    const db = await this._openDb();
    if (!db) return;
    for (const s of ['meta', 'hotels', 'media', 'public']) {
      try {
        await new Promise((resolve) => {
          const tx = db.transaction(s, 'readwrite');
          tx.objectStore(s).clear();
          tx.oncomplete = () => resolve();
          tx.onerror = () => resolve();
        });
      } catch (_) {}
    }
  }
}

export function createCacheStore(opts = {}) {
  return new IndexedDbCacheStore(opts);
}
