import { loadLatestProjectConfiguration } from "./projectViewerApi.js";
import { loadProjectAssets } from "./projectAssetApi.js";

export async function loadEditableProject(projectId, signal, onConfiguration) {
  const result = await loadLatestProjectConfiguration(projectId, signal);
  signal?.throwIfAborted();
  onConfiguration?.(result);
  const sessionAssets = await loadProjectAssets(projectId, result.revision, result.layout, signal, result.assetManifest, { sessionOnly: true });
  if (signal?.aborted) throw new DOMException("프로젝트 열기가 취소되었습니다.", "AbortError");
  return { ...result, sessionAssets };
}
