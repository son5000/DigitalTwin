import { loadLatestProjectConfiguration } from "./projectViewerApi.js";
import { loadProjectAssets } from "./projectAssetApi.js";
import { bindSessionArchive } from "./projectSession.js";
import { removeAbandonedViewerFiles } from "./viewerArchiveFile.js";

export async function loadEditableProject(projectId, signal, onConfiguration) {
  void removeAbandonedViewerFiles().catch(() => {});
  const result = await loadLatestProjectConfiguration(projectId, signal);
  signal?.throwIfAborted();
  onConfiguration?.(result);
  let release;
  try {
    const sessionAssets = await loadProjectAssets(projectId, result.revision, result.layout, signal, result.assetManifest, {
      sessionOnly: true, onViewerFile: signal && ((dispose) => { release = dispose; }),
    });
    signal?.throwIfAborted();
    if (release) bindSessionArchive(sessionAssets, signal, release);
    return { ...result, sessionAssets };
  } catch (error) {
    release?.();
    throw error;
  }
}
