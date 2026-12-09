import { CUSTOM_ASSET_PROJECT_ID } from "../core/customAssetTypes";
import { migrateCustomAsset } from "../core/customAssetMigrations";
import { createIndexedDbAdapter } from "./indexedDbAdapter";
import { createLocalStorageAdapter } from "./localStorageAdapter";
import { activeSessionProject, listSessionAssets, sessionAsset, putSessionAsset, removeSessionAsset } from "../../portal/projects/projectSession.js";

export function createCustomAssetRepository(projectId = CUSTOM_ASSET_PROJECT_ID) {
  const indexedDb = createIndexedDbAdapter(projectId);
  const fallback = createLocalStorageAdapter(projectId);
  const channel = typeof BroadcastChannel === "function" ? new BroadcastChannel(`custom-assets:${projectId}`) : null;
  let useFallback = false;
  const drafts = new Map();

  async function execute(method, ...args) {
    if (useFallback) return fallback[method](...args);
    try {
      return await indexedDb[method](...args);
    } catch {
      useFallback = true;
      return fallback[method](...args);
    }
  }

  function announce(detail) {
    channel?.postMessage(detail);
    window.dispatchEvent(new CustomEvent("custom-assets:changed", { detail }));
  }

  return {
    projectId,
    async list(type) {
      const stored = await execute("list").catch((error) => { if (listSessionAssets("custom").length) return []; throw error; });
      const temporary = listSessionAssets("custom");
      const assets = [...stored.filter((asset) => !temporary.some((item) => item.id === asset.id)), ...temporary];
      return assets
        .map(migrateCustomAsset)
        .filter(Boolean)
        .filter((asset) => !type || asset.type === type)
        .sort((left, right) => String(right.updatedAt).localeCompare(String(left.updatedAt)));
    },
    async get(id) { return migrateCustomAsset(sessionAsset("custom", id) ?? await execute("get", id)); },
    async save(source) {
      const asset = migrateCustomAsset(source);
      if (!asset) throw new Error("저장할 커스텀 에셋이 올바르지 않습니다.");
      if (!putSessionAsset("custom", asset)) await execute("save", asset);
      announce({ action: "save", assetId: asset.id, revision: asset.revision, updatedAt: asset.updatedAt });
      return asset;
    },
    async delete(id) {
      if (!removeSessionAsset("custom", id)) {
        await execute("delete", id);
        localStorage.removeItem(`custom-asset-draft:${projectId}:${id}`);
      }
      drafts.delete(id);
      announce({ action: "delete", assetId: id });
    },
    saveDraft(asset) {
      if (sessionAsset("custom", asset.id) || activeSessionProject()) { drafts.set(asset.id, asset); return; }
      localStorage.setItem(`custom-asset-draft:${projectId}:${asset.id}`, JSON.stringify(asset));
      localStorage.setItem(`custom-asset-last-opened:${projectId}`, asset.id);
    },
    loadDraft(id) {
      if (drafts.has(id)) return migrateCustomAsset(drafts.get(id));
      try { return migrateCustomAsset(JSON.parse(localStorage.getItem(`custom-asset-draft:${projectId}:${id}`))); }
      catch { return null; }
    },
    clearDraft(id) { if (!drafts.delete(id)) localStorage.removeItem(`custom-asset-draft:${projectId}:${id}`); },
    getLastOpenedId() { return localStorage.getItem(`custom-asset-last-opened:${projectId}`); },
    subscribe(listener) {
      const onMessage = (event) => listener(event.data);
      const onCustomEvent = (event) => listener(event.detail);
      const onStorage = (event) => {
        if (event.key?.startsWith(`custom-assets:${projectId}`)) listener({ action: "storage" });
      };
      channel?.addEventListener("message", onMessage);
      window.addEventListener("custom-assets:changed", onCustomEvent);
      window.addEventListener("storage", onStorage);
      return () => {
        channel?.removeEventListener("message", onMessage);
        window.removeEventListener("custom-assets:changed", onCustomEvent);
        window.removeEventListener("storage", onStorage);
      };
    },
  };
}

export const customAssetRepository = createCustomAssetRepository();
