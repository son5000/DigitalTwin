import { SERVICE_TITLES } from "./operationsModel.js";

export function getOperationsSection(pathname) {
  const match = pathname.match(/^\/viewer\/operations(?:\/([^/]+))?\/?$/);
  const section = match?.[1] ?? (match ? "assets" : null);
  return Object.hasOwn(SERVICE_TITLES, section) ? section : null;
}

export function getViewerServicePath(section, search = "") {
  const current = new URLSearchParams(search);
  const projectId = current.get("project");
  const params = new URLSearchParams(projectId ? { project: projectId } : {});
  const developer = current.get("developer");
  if (projectId && ["0", "1"].includes(developer)) params.set("developer", developer);
  const query = params.size ? `?${params}` : "";
  const path = section && Object.hasOwn(SERVICE_TITLES, section)
    ? `/viewer/operations/${section}` : "/viewer";
  return path + query;
}

export function navigateViewerService(section, record = null) {
  const path = getViewerServicePath(section, window.location.search);
  if (window.location.pathname + window.location.search === path && !record) return;
  window.history.pushState({ operationsRecord: record }, "", path);
  window.dispatchEvent(new PopStateEvent("popstate"));
}
