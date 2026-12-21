// Only the editor can mark a local snapshot. The key and blob URL cannot be
// serialized into a project or supplied by a server telemetry response.
export const snapshotUrl = Symbol("editorVisionSnapshot");
export const editorSnapshot = Symbol("editorSensorSnapshot");

export function createEditorSnapshots(load) {
  let frames = new Map();
  const requests = new Map();
  const listeners = new Set();
  function publish(id, value) {
    const next = new Map(frames);
    if (value) next.set(id, value);
    else next.delete(id);
    frames = next;
    listeners.forEach((listener) => listener());
  }
  function release(frame) {
    if (frame?.[snapshotUrl]) URL.revokeObjectURL(frame[snapshotUrl]);
  }
  async function refresh(id) {
    if (!id || requests.has(id)) return;
    const controller = new AbortController();
    const previous = frames.get(id);
    requests.set(id, controller);
    publish(id, { ...previous, loading: true, error: null });
    let response;
    try {
      const { frame, blob } = await load(id, controller.signal, (value) => { response = value; });
      if (controller.signal.aborted) return;
      publish(id, { ...frame, [editorSnapshot]: true, ...(blob && { [snapshotUrl]: URL.createObjectURL(blob) }), response, loading: false });
      release(previous);
    } catch (error) {
      if (controller.signal.aborted) return;
      const message = error.status === 404 || error.status === 409
        ? "센서에서 가져올 데이터가 없습니다." : "센서 데이터를 불러오지 못했습니다.";
      publish(id, { ...previous, response, loading: false,
        error: previous?.[editorSnapshot] ? message + " 이전 데이터를 유지합니다." : message });
    } finally {
      if (requests.get(id) === controller) requests.delete(id);
    }
  }
  function sync(connected, active) {
    for (const [id, frame] of frames) {
      if (connected.includes(id)) continue;
      requests.get(id)?.abort();
      requests.delete(id);
      release(frame);
      publish(id, null);
    }
    // View changes, calibration edits and a failed first request must not retry.
    for (const id of active) if (!frames.has(id)) void refresh(id);
  }
  return {
    sync, refresh, dispose: () => sync([], []),
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    getSnapshot: () => frames,
  };
}
