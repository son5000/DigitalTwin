const listeners = new Set();
let current = null, sequence = 0;
const lastShown = new Map();
export function subscribeCommunication(listener) {
  listeners.add(listener);
  return () => { listeners.delete(listener); if (!listeners.size) { current = null; lastShown.clear(); } };
}
export const getCommunication = () => current;
export function dismissCommunication() { current = null; listeners.forEach((listener) => listener()); }
export function reportCommunicationError(error = {}, { signal, media = false } = {}) {
  if (!listeners.size || error.name === "AbortError" || (signal?.aborted && signal.reason?.name !== "TimeoutError")) return;
  const message = media ? "영상 또는 음원을 불러오지 못했습니다. 잠시 후 다시 시도해 주세요."
    : [401, 403].includes(error.status) ? "데이터에 접근할 수 없습니다. 로그인 상태와 접근 권한을 확인해 주세요."
      : "서버와 통신하지 못해 일부 데이터를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.";
  const now = Date.now();
  if (lastShown.has(message) && now - lastShown.get(message) < 30000) return;
  lastShown.set(message, now);
  current = { id: ++sequence, message };
  listeners.forEach((listener) => listener());
}

// Observe failures without changing callers' response parsing or retry behavior.
export async function viewerFetch(url, options = {}) {
  try {
    const response = await fetch(url, options);
    const missingMapping = response.status === 404 && /\/equipment-mappings(?:\?|$)/.test(String(url));
    // The audio panel handles spatial mapping conflicts and reports any playback failure.
    const audioConflict = response.status === 409 && options.method === "POST" && /\/equipment\/[^/]+\/audio(?:\/sessions)?$/.test(String(url));
    if (!response.ok && !missingMapping && !audioConflict) reportCommunicationError({ status: response.status }, options);
    return response;
  } catch (error) { reportCommunicationError(error, options); throw error; }
}
