'use strict';

/**
 * Deterministic in-memory MockIndexedDBHarness for Node tests.
 * Supports:
 * - Separate databases by name & version
 * - Simulating `onblocked` (when a DB is held open at an older version without closing)
 * - Simulating `onversionchange`
 * - Simulating hung open requests (never resolves -> exercises hard timeout guard)
 * - Full `transaction().objectStore().get/put/delete/getAll/clear` async callbacks
 */
function createMockIndexedDB(opts = {}) {
  const databases = new Map(); // name -> { version, stores: Map<storeName, Map<key, val>>, openConns: Set }
  const mode = {
    hangDbNames: new Set(opts.hangDbNames || []),
    blockDbNames: new Set(opts.blockDbNames || []),
    failDbNames: new Set(opts.failDbNames || [])
  };

  function makeReq() {
    return {
      result: undefined,
      error: null,
      onsuccess: null,
      onerror: null,
      onupgradeneeded: null,
      onblocked: null
    };
  }

  function makeStoreHandle(storeMap, keyPath) {
    return {
      createIndex() { return {}; },
      count() {
        const req = makeReq();
        queueMicrotask(() => {
          req.result = storeMap.size;
          if (typeof req.onsuccess === 'function') req.onsuccess({ target: req });
        });
        return req;
      },
      get(key) {
        const req = makeReq();
        queueMicrotask(() => {
          req.result = storeMap.has(key) ? structuredClone(storeMap.get(key)) : undefined;
          if (typeof req.onsuccess === 'function') req.onsuccess({ target: req });
        });
        return req;
      },
      put(val, explicitKey) {
        const req = makeReq();
        queueMicrotask(() => {
          const k = explicitKey !== undefined ? explicitKey : (keyPath ? val?.[keyPath] : undefined);
          storeMap.set(k, structuredClone(val));
          req.result = k;
          if (typeof req.onsuccess === 'function') req.onsuccess({ target: req });
        });
        return req;
      },
      delete(key) {
        const req = makeReq();
        queueMicrotask(() => {
          storeMap.delete(key);
          req.result = undefined;
          if (typeof req.onsuccess === 'function') req.onsuccess({ target: req });
        });
        return req;
      },
      clear() {
        const req = makeReq();
        queueMicrotask(() => {
          storeMap.clear();
          req.result = undefined;
          if (typeof req.onsuccess === 'function') req.onsuccess({ target: req });
        });
        return req;
      },
      getAll() {
        const req = makeReq();
        queueMicrotask(() => {
          req.result = [...storeMap.values()].map((v) => structuredClone(v));
          if (typeof req.onsuccess === 'function') req.onsuccess({ target: req });
        });
        return req;
      },
      getAllKeys() {
        const req = makeReq();
        queueMicrotask(() => {
          req.result = [...storeMap.keys()];
          if (typeof req.onsuccess === 'function') req.onsuccess({ target: req });
        });
        return req;
      }
    };
  }

  function createDbHandle(dbEntry) {
    const conn = {
      name: dbEntry.name,
      version: dbEntry.version,
      closed: false,
      onversionchange: null,
      objectStoreNames: {
        contains(storeName) {
          return dbEntry.stores.has(storeName);
        }
      },
      createObjectStore(storeName, options = {}) {
        if (!dbEntry.stores.has(storeName)) {
          dbEntry.stores.set(storeName, { map: new Map(), keyPath: options.keyPath || null });
        }
        const entry = dbEntry.stores.get(storeName);
        return makeStoreHandle(entry.map, entry.keyPath);
      },
      transaction(storeName) {
        const name = Array.isArray(storeName) ? storeName[0] : storeName;
        const tx = {
          oncomplete: null,
          onerror: null,
          onabort: null,
          error: null,
          objectStore(sName) {
            const target = dbEntry.stores.get(sName || name);
            if (!target) throw new Error(`ObjectStore not found: ${sName || name}`);
            return makeStoreHandle(target.map, target.keyPath);
          }
        };
        setTimeout(() => {
          if (typeof tx.oncomplete === 'function') tx.oncomplete({ target: tx });
        }, 0);
        return tx;
      },
      close() {
        conn.closed = true;
        dbEntry.openConns.delete(conn);
      }
    };
    dbEntry.openConns.add(conn);
    return conn;
  }

  const openCalls = [];

  const api = {
    openCalls,
    mode,
    databases,
    open(name, requestedVersion = 1) {
      openCalls.push({ name, version: requestedVersion });
      const req = makeReq();
      if (mode.hangDbNames.has(name)) {
        // Deliberately never fires any event -> tests timeout guard
        return req;
      }
      setTimeout(() => {
        if (mode.failDbNames.has(name)) {
          req.error = new Error(`MockIDB forced error on ${name}`);
          if (typeof req.onerror === 'function') req.onerror({ target: req });
          return;
        }
        if (mode.blockDbNames.has(name)) {
          if (typeof req.onblocked === 'function') req.onblocked({ target: req });
          return;
        }
        let dbEntry = databases.get(name);
        const isNew = !dbEntry;
        if (!dbEntry) {
          dbEntry = { name, version: requestedVersion, stores: new Map(), openConns: new Set() };
          databases.set(name, dbEntry);
        } else if (requestedVersion > dbEntry.version) {
          // Notify existing open connections
          for (const existing of [...dbEntry.openConns]) {
            if (typeof existing.onversionchange === 'function') {
              existing.onversionchange({ oldVersion: dbEntry.version, newVersion: requestedVersion });
            }
          }
          if (dbEntry.openConns.size > 0) {
            if (typeof req.onblocked === 'function') req.onblocked({ target: req });
            return;
          }
          dbEntry.version = requestedVersion;
        }
        const conn = createDbHandle(dbEntry);
        req.result = conn;
        if (isNew || (requestedVersion > 1 && dbEntry.version === requestedVersion)) {
          if (typeof req.onupgradeneeded === 'function') {
            req.onupgradeneeded({ target: req, oldVersion: isNew ? 0 : requestedVersion - 1, newVersion: requestedVersion });
          }
        }
        if (typeof req.onsuccess === 'function') req.onsuccess({ target: req });
      }, 0);
      return req;
    }
  };

  return api;
}

module.exports = { createMockIndexedDB };
