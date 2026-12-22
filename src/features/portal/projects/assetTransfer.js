import { createSHA256 } from "hash-wasm";
import { openViewerArchiveFile } from "./viewerArchiveFile.js";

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

// A streamed Response.blob() can exhaust the browser's temporary disk budget
// even when the download itself succeeds. Keep small, independently backed
// parts and let ZIP slices reference them without a contiguous archive buffer.
const PART_BYTES = 4 * 1024 * 1024;

function storageError(cause) {
  return Object.assign(new Error("프로젝트 파일을 임시로 보관할 수 없습니다.", { cause }), { code: "ASSET_STORAGE" });
}

async function readNativeParts(body, type, consume, signal, scratch) {
  const parts = [];
  let buffer, used = 0;
  async function flush() {
    if (!used) return;
    try {
      const bytes = buffer.subarray(0, used);
      if (scratch) await scratch.write(bytes);
      else {
        const part = new Blob([bytes]);
        // Wait for browser storage before reusing the buffer and reading more.
        await part.slice(-1).arrayBuffer();
        parts.push(part);
      }
      used = 0;
    } catch (cause) {
      throw storageError(cause);
    }
  }
  await body.pipeTo(new WritableStream({
    async write(chunk) {
      consume(chunk);
      if (!buffer) {
        try { buffer = new Uint8Array(PART_BYTES); }
        catch (cause) { throw storageError(cause); }
      }
      for (let offset = 0; offset < chunk.length;) {
        signal.throwIfAborted();
        const count = Math.min(PART_BYTES - used, chunk.length - offset);
        buffer.set(chunk.subarray(offset, offset + count), used);
        used += count;
        offset += count;
        if (used === PART_BYTES) await flush();
      }
    },
    close: flush,
  }), { signal });
  try { return scratch ? await scratch.finish(type) : new Blob(parts, { type }); }
  catch (cause) { throw storageError(cause); }
}

export async function readAssetDownload(fetcher, url, signal, { native, maxBytes, onBytes, onViewerFile }) {
  const controller = new AbortController();
  const requestSignal = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
  let timer, scratch;
  function resetTimer() {
    clearTimeout(timer);
    timer = setTimeout(() => controller.abort(new DOMException("자산 다운로드가 지연되고 있습니다.", "TimeoutError")),
      native ? RESPONSE_IDLE_MS : 120_000);
  }
  const limitError = () => new Error(native ? "원본 자산 압축파일은 2GiB 이하여야 합니다." : "자산 파일은 512MiB 이하여야 합니다.");
  resetTimer();
  try {
    const response = await fetcher(url, { signal: requestSignal, credentials: "same-origin", redirect: "error", ...(native && { cache: "no-store" }) });
    if (native) resetTimer();
    if (!response.ok) throw new Error(`서버 자산 파일을 내려받지 못했습니다 (${response.status}).`);
    const length = Number(response.headers.get("content-length"));
    if (length > maxBytes) {
      await response.body?.cancel();
      throw limitError();
    }
    if (!response.body) throw new Error("서버 자산 파일이 비어 있습니다.");
    const hash = await createSHA256();
    const total = response.headers.get("content-encoding") ? 0 : length;
    let bytes = 0;
    function consume(chunk) {
      bytes += chunk.byteLength;
      if (bytes > maxBytes) throw limitError();
      if (native && chunk.byteLength) resetTimer();
      hash.update(chunk);
      onBytes?.(bytes, total);
    }
    const type = response.headers.get("content-type") || "application/octet-stream";
    let blob;
    if (native) {
      if (onViewerFile && (!total || total > 256 * 1024 * 1024)) scratch = await openViewerArchiveFile();
      blob = await readNativeParts(response.body, type, consume, requestSignal, scratch);
      if (blob.size !== bytes) throw storageError(new Error("Incomplete asset download"));
    } else {
      const stream = response.body.pipeThrough(new TransformStream({
        transform(chunk, output) { consume(chunk); output.enqueue(chunk); },
      }), { signal: requestSignal });
      blob = await new Response(stream, { headers: { "Content-Type": type } }).blob();
    }
    requestSignal.throwIfAborted();
    computedHashes.set(blob, hash.digest("hex"));
    if (scratch) onViewerFile(scratch.release);
    return blob;
  } catch (error) {
    scratch?.release();
    throw error;
  } finally {
    clearTimeout(timer);
  }
}
