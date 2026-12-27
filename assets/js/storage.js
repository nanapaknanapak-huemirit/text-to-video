import { DB_NAME, DB_STORE, STORAGE_KEY } from "./constants.js";
import { createDefaultProject, normalizeProject, serializeProject } from "./state.js";

function storage() {
  try {
    return globalThis.localStorage || null;
  } catch {
    return null;
  }
}

export function loadProject() {
  const store = storage();
  if (!store) return createDefaultProject();
  try {
    const raw = store.getItem(STORAGE_KEY);
    if (!raw) return createDefaultProject();
    return normalizeProject(JSON.parse(raw));
  } catch {
    return createDefaultProject();
  }
}

export function saveProject(project) {
  const store = storage();
  if (!store) return false;
  try {
    store.setItem(STORAGE_KEY, serializeProject(project));
    return true;
  } catch {
    return false;
  }
}

export function clearSavedProject() {
  const store = storage();
  if (!store) return false;
  try {
    store.removeItem(STORAGE_KEY);
    return true;
  } catch {
    return false;
  }
}

function openDb() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB is not available"));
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
      const db = request.result;
      if (!db.objectStoreNames.contains(DB_STORE)) db.createObjectStore(DB_STORE);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error("Could not open audio storage"));
    request.onblocked = () => reject(new Error("Audio storage is blocked by another tab"));
  });
}

function runRequest(mode, operation) {
  return openDb().then(
    (db) =>
      new Promise((resolve, reject) => {
        let request;
        try {
          const tx = db.transaction(DB_STORE, mode);
          tx.oncomplete = () => {
            db.close();
            resolve(request?.result);
          };
          tx.onerror = () => {
            db.close();
            reject(tx.error || new Error("Audio storage request failed"));
          };
          tx.onabort = () => {
            db.close();
            reject(tx.error || new Error("Audio storage request aborted"));
          };
          request = operation(tx.objectStore(DB_STORE));
        } catch (error) {
          db.close();
          reject(error);
        }
      })
  );
}

export function saveNarrationBlob(sceneId, blob) {
  return runRequest("readwrite", (store) => store.put(blob, sceneId)).then(() => true);
}

export function loadNarrationBlob(sceneId) {
  return runRequest("readonly", (store) => store.get(sceneId)).then((value) => value || null);
}

export function deleteNarrationBlob(sceneId) {
  return runRequest("readwrite", (store) => store.delete(sceneId)).then(() => true);
}

export function clearNarrationBlobs() {
  return runRequest("readwrite", (store) => store.clear()).then(() => true);
}

export function listNarrationIds() {
  return runRequest("readonly", (store) => store.getAllKeys()).then((keys) => keys.map(String));
}

export function pruneNarrationBlobs(keepIds) {
  const keep = keepIds instanceof Set ? keepIds : new Set(keepIds || []);
  return openDb().then(
    (db) =>
      new Promise((resolve, reject) => {
        try {
          const tx = db.transaction(DB_STORE, "readwrite");
          const store = tx.objectStore(DB_STORE);
          const request = store.openCursor();
          request.onsuccess = () => {
            const cursor = request.result;
            if (!cursor) return;
            if (!keep.has(String(cursor.key))) cursor.delete();
            cursor.continue();
          };
          tx.oncomplete = () => {
            db.close();
            resolve(true);
          };
          tx.onerror = () => {
            db.close();
            reject(tx.error || new Error("Could not prune narration storage"));
          };
          tx.onabort = () => {
            db.close();
            reject(tx.error || new Error("Narration storage cleanup aborted"));
          };
        } catch (error) {
          db.close();
          reject(error);
        }
      })
  );
}
