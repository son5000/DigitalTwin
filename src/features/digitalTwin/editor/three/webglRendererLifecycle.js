// A removed canvas alone does not release its WebGL context. Dispose this owner
// after scene resources, and stop pending work before reacting to a GPU failure.
export function createWebGLRendererLifecycle(createRenderer, onFailure) {
  let renderer;
  try {
    renderer = createRenderer();
  } catch (error) {
    onFailure(error);
    return null;
  }
  let disposed = false;
  let failed = false;
  const fail = (error) => {
    if (disposed || failed) return;
    failed = true;
    onFailure(error);
  };
  const lost = (event) => {
    event.preventDefault();
    fail(new Error("WEBGL_CONTEXT_LOST"));
  };
  renderer.domElement.addEventListener("webglcontextlost", lost);
  return {
    renderer,
    fail,
    dispose() {
      if (disposed) return;
      disposed = true;
      renderer.domElement.removeEventListener("webglcontextlost", lost);
      try { renderer.dispose(); }
      finally {
        try { renderer.forceContextLoss(); }
        finally { renderer.domElement.remove(); }
      }
    },
  };
}
