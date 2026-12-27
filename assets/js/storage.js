import { DB_NAME, DB_STORE, STORAGE_KEY } from "./constants.js";
import { createDefaultProject, normalizeProject, serializeProject } from "./state.js";

function localStorageHandle() {
  try {
    return globalThis.localStorage || null;
  } catch {
    return null;
  }
}

export function loadProject() {
  const store = localStorageHandle();
  if (!store) return createDefaultProject();
  try {
    const saved = store.getItem(STORAGE_KEY);
    if (!saved) return createDefaultProject();
    return normalizeProject(JSON.parse(saved));
  } catch {
    return createDefaultProject();
  }
}

export function saveProject(project) {
  const store = localStorageHandle();
  if (!store) return false;
  try {
    store.setItem(STORAGE_KEY, serializeProject(project));
    return true;
  } catch {
    return false;
  }
}

export function clearSavedProject() {
  const store = localStorageHandle();
  if (!store) return false;
  try {
    store.removeItem(STORAGE_KEY);
    return true;
  } catch {
    return false;
  }
}

function openDatabase() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB is unavailable."));
      return;
    }
    let request;
    try {
      request = indexedDB.open(DB_NAME, 1);
    } catch (error) {
      reject(error);
      return;
    }
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(DB_STORE)) database.createObjectStore(DB_STORE);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error("Could not open narration storage."));
    request.onblocked = () => reject(new Error("Narration storage is blocked by another tab."));
  });
}

function transact(mode, work) {
  return openDatabase().then(
    (database) =>
      new Promise((resolve, reject) => {
        let request = null;
        let finished = false;
        const finish = (callback, value) => {
          if (finished) return;
          finished = true;
          try {
            database.close();
          } catch {
            return;
          }
          callback(value);
        };
        let transaction;
        try {
          transaction = database.transaction(DB_STORE, mode);
        } catch (error) {
          finish(reject, error);
          return;
        }
        transaction.oncomplete = () => finish(resolve, request ? request.result : undefined);
        transaction.onerror = () => finish(reject, transaction.error || new Error("Narration storage request failed."));
        transaction.onabort = () => finish(reject, transaction.error || new Error("Narration storage request was aborted."));
        try {
          request = work(transaction.objectStore(DB_STORE));
        } catch (error) {
          try {
            transaction.abort();
          } catch {
            finish(reject, error);
          }
        }
      })
  );
}

function mutate(mode, work) {
  return transact(mode, work).then(() => true);
}

export function saveNarrationBlob(sceneId, blob) {
  return mutate("readwrite", (store) => store.put(blob, sceneId));
}

export function loadNarrationBlob(sceneId) {
  return transact("readonly", (store) => store.get(sceneId)).then((value) => value || null);
}

export function deleteNarrationBlob(sceneId) {
  return mutate("readwrite", (store) => store.delete(sceneId));
}

export function clearNarrationBlobs() {
  return mutate("readwrite", (store) => store.clear());
}

export function listNarrationIds() {
  return transact("readonly", (store) => store.getAllKeys()).then((keys) =>
    Array.from(keys || [], (key) => String(key))
  );
}

export function pruneNarrationBlobs(keepIds) {
  const keep = keepIds instanceof Set ? keepIds : new Set(Array.from(keepIds || [], (id) => String(id)));
  return openDatabase().then(
    (database) =>
      new Promise((resolve, reject) => {
        let finished = false;
        let cursorRequest = null;
        const finish = (callback, value) => {
          if (finished) return;
          finished = true;
          try {
            database.close();
          } catch {
            return;
          }
          callback(value);
        };
        let transaction;
        try {
          transaction = database.transaction(DB_STORE, "readwrite");
        } catch (error) {
          finish(reject, error);
          return;
        }
        transaction.oncomplete = () => finish(resolve, true);
        transaction.onerror = () => finish(reject, transaction.error || new Error("Narration storage cleanup failed."));
        transaction.onabort = () => finish(reject, transaction.error || new Error("Narration storage cleanup aborted."));
        try {
          cursorRequest = transaction.objectStore(DB_STORE).openCursor();
        } catch (error) {
          try {
            transaction.abort();
          } catch {
            finish(reject, error);
          }
          return;
        }
        cursorRequest.onsuccess = () => {
          const cursor = cursorRequest.result;
          if (!cursor) return;
          if (!keep.has(String(cursor.key))) cursor.delete();
          cursor.continue();
        };
      })
  );
}
