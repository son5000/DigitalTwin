import { createSHA256 } from "hash-wasm";

// The server allows 120 s without upload bytes and 1,800 s for validation
// or the next download read. Allow extra time for the server's error response.
const UPLOAD_IDLE_MS = 150_000;
const RESPONSE_IDLE_MS = 1_860_000;
const computedHashes = new WeakMap();

export async function sha256(blob, signal) {
  signal?.throwIfAborted();
  if (computedHashes.has(blob)) return computedHashes.get(blob);
  const hash = await createSHA256();
  const step = 1024 * 1024;
  for (let offset = 0; offset < blob.size; offset += step) {
    const bytes = await blob.slice(offset, offset + step).arrayBuffer();
    signal?.throwIfAborted();
    hash.update(new Uint8Array(bytes));
  }
  const digest = hash.digest("hex");
  computedHashes.set(blob, digest);
  return digest;
}

// Fetch does not expose upload progress. XHR lets us restart the idle timer
// as bytes are sent and switch to the validation window after the final byte.
export function sendAssetForm(url, { body, signal }, info) {
  signal?.throwIfAborted();
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    let timer;
    const cancel = () => xhr.abort();
    const watch = (phase, idleMs) => {
      clearTimeout(timer);
      info.phase = phase;
      info.idleTimeoutMs = idleMs;
      timer = setTimeout(() => {
        reject(new DOMException("파일 전송 또는 서버 응답이 지연되고 있습니다.", "TimeoutError"));
        xhr.abort();
      }, idleMs);
    };
    xhr.open("POST", url);
    xhr.upload.onprogress = (event) => {
      info.sentBytes = event.loaded;
      watch("upload", UPLOAD_IDLE_MS);
    };
    xhr.upload.onload = () => watch("validation", RESPONSE_IDLE_MS);
    xhr.onprogress = () => watch("response", RESPONSE_IDLE_MS);
    xhr.onabort = () => reject(signal?.reason ?? new DOMException("전송이 취소되었습니다.", "AbortError"));
    xhr.onerror = () => reject(new TypeError("서버에서 파일 전송 결과를 받지 못했습니다."));
    xhr.onload = () => resolve({
      ok: xhr.status >= 200 && xhr.status < 300,
      status: xhr.status, statusText: xhr.statusText, url: xhr.responseURL,
      headers: { get: (name) => xhr.getResponseHeader(name) },
      text: async () => xhr.responseText,
    });
    function cleanup() {
      clearTimeout(timer);
      signal?.removeEventListener("abort", cancel);
    }
    xhr.onloadend = cleanup;
    signal?.addEventListener("abort", cancel, { once: true });
    watch("upload", UPLOAD_IDLE_MS);
    try { xhr.send(body); }
    catch (error) { cleanup(); reject(error); }
  });
}

export async function readAssetDownload(fetcher, url, signal, { native, maxBytes }) {
  const controller = new AbortController();
  const requestSignal = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
  let timer;
  function resetTimer() {
    clearTimeout(timer);
    timer = setTimeout(() => controller.abort(new DOMException("자산 다운로드가 지연되고 있습니다.", "TimeoutError")),
      native ? RESPONSE_IDLE_MS : 120_000);
  }
  const limitError = () => new Error(native ? "원본 자산 압축파일은 2GiB 이하여야 합니다." : "자산 파일은 512MiB 이하여야 합니다.");
  resetTimer();
  try {
    const response = await fetcher(url, { signal: requestSignal, credentials: "same-origin", redirect: "error" });
    if (native) resetTimer();
    if (!response.ok) throw new Error(`서버 자산 파일을 내려받지 못했습니다 (${response.status}).`);
    if (Number(response.headers.get("content-length")) > maxBytes) {
      await response.body?.cancel();
      throw limitError();
    }
    if (!response.body) throw new Error("서버 자산 파일이 비어 있습니다.");
    const hash = await createSHA256();
    let bytes = 0;
    const stream = response.body.pipeThrough(new TransformStream({
      transform(chunk, output) {
        bytes += chunk.byteLength;
        if (bytes > maxBytes) throw limitError();
        if (native && chunk.byteLength) resetTimer();
        hash.update(chunk);
        output.enqueue(chunk);
      },
    }), { signal: requestSignal });
    // Let the browser spool the result without retaining a JS array of all chunks.
    const headers = { "Content-Type": response.headers.get("content-type") || "application/octet-stream" };
    const blob = await new Response(stream, { headers }).blob();
    requestSignal.throwIfAborted();
    computedHashes.set(blob, hash.digest("hex"));
    return blob;
  } finally {
    clearTimeout(timer);
  }
}
