import { SERVICE_TITLES } from "./operationsModel.js";
import { ASSET_SERVICES, ASSET_TABS } from "./assetOperations.js";

export function getOperationsSection(pathname) {
  const match = pathname.match(/^\/viewer\/operations(?:\/([^/]+))?\/?$/);
  const section = match?.[1] ?? (match ? "assets" : null);
  return Object.hasOwn(SERVICE_TITLES, section) ? section : null;
}

export function getViewerServicePath(section, search = "", context = {}) {
  const current = new URLSearchParams(search);
  const projectId = current.get("project");
  const params = new URLSearchParams(projectId ? { project: projectId } : {});
  const developer = current.get("developer");
  if (projectId && ["0", "1"].includes(developer)) params.set("developer", developer);
  const assetSection = ASSET_SERVICES.includes(section);
  if (projectId && assetSection) {
    const assetId = context.assetId ?? current.get("asset");
    const tab = context.tab ?? (section === "assets" ? current.get("tab") : section);
    if (assetId) params.set("asset", assetId);
    if (tab && tab !== "overview" && Object.hasOwn(ASSET_TABS, tab)) params.set("tab", tab);
  }
  const query = params.size ? `?${params}` : "";
  const path = section && Object.hasOwn(SERVICE_TITLES, section)
    ? `/viewer/operations/${assetSection ? "assets" : section}` : "/viewer";
  return path + query;
}

export function navigateViewerService(section, record = null, context = {}) {
  const path = getViewerServicePath(section, window.location.search, { ...(record?.assetId ? { assetId: record.assetId } : {}), ...context });
  if (window.location.pathname + window.location.search === path && !record) return;
  window.history.pushState({ operationsRecord: record }, "", path);
  window.dispatchEvent(new PopStateEvent("popstate"));
}
