import { sessionAsset, putSessionAsset, removeSessionAsset } from "../../../portal/projects/projectSession.js";
const DATABASE_NAME = "digital-twin-equipment-assets";
const STORE_NAME = "assets";
const DATABASE_VERSION = 1;
const assetCache = new Map();

function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE_NAME)) {
        request.result.createObjectStore(STORE_NAME, { keyPath: "id" });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("설비 파일 저장소를 열 수 없습니다."));
  });
}

async function transact(mode, callback) {
  const database = await openDatabase();
  try {
    return await new Promise((resolve, reject) => {
      const transaction = database.transaction(STORE_NAME, mode);
      const request = callback(transaction.objectStore(STORE_NAME));
      transaction.oncomplete = () => resolve(request.result ?? null);
      transaction.onabort = transaction.onerror = () => reject(transaction.error ?? request.error ?? new Error("설비 파일 저장 작업에 실패했습니다."));
    });
  } finally {
    database.close();
  }
}

export const equipmentAssetRepository = {
  async put(asset) {
    if (putSessionAsset("equipment", asset)) return asset;
    await transact("readwrite", (store) => store.put(asset));
    return asset;
  },
  async get(id) {
    const temporary = sessionAsset("equipment", id);
    if (temporary) return temporary;
    if (!assetCache.has(id)) assetCache.set(id, transact("readonly", (store) => store.get(id)));
    try {
      return await assetCache.get(id);
    } finally {
      // Cache only in-flight reads, not all large uploaded Blobs for the session.
      assetCache.delete(id);
    }
  },
  async remove(id) {
    if (removeSessionAsset("equipment", id)) return;
    assetCache.delete(id);
    return transact("readwrite", (store) => store.delete(id));
  },
};
