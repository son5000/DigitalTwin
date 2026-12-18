// The two screens share a scale. Only completed work advances it, never a timer.
const PROJECT_READY = 60;

export function createViewerLoadingProgress({ projectReady = false } = {}) {
  let value = projectReady ? PROJECT_READY : 0;
  const listeners = new Set();
  function advance(next) {
    if (!Number.isFinite(next)) return;
    const percent = Math.min(100, Math.floor(next));
    if (percent <= value) return;
    value = percent;
    listeners.forEach((listener) => listener());
  }
  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    read: () => value,
    configuration: () => advance(8),
    assets: (fraction) => advance(8 + 48 * Math.min(1, fraction)),
    scene: () => advance(65),
    models: (fraction) => advance(65 + 25 * Math.min(1, fraction)),
    textures: (fraction) => advance(90 + 8 * Math.min(1, fraction)),
    complete: () => advance(100),
  };
}
