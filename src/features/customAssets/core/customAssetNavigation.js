import { allowAppNavigation } from "../../../navigationGuard.js";

export function navigateTo(path) {
  if (!allowAppNavigation()) return;
  if (window.location.pathname === path) return;
  window.history.pushState({}, "", path);
  window.dispatchEvent(new PopStateEvent("popstate"));
}

export function getCustomBuildingEditPath(assetId) {
  return `/custom/buildings/${encodeURIComponent(assetId)}/edit`;
}

export function getCustomEquipmentEditPath(assetId) {
  return `/custom/equipment/${encodeURIComponent(assetId)}/edit`;
}
