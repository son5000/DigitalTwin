import { equipmentPath, monitoringApiBase, monitoringRequest } from "./monitoringClient.js";

const sessionsPath = ({ projectId, equipmentId }) => `${equipmentPath(projectId, equipmentId)}/audio/sessions`;
const releaseDelays = [400, 900, 1800, 3000];

export async function createListenSession(source) {
  const { projectId, equipmentId, sensorId, slotId, synthetic } = source;
  if (!projectId || !equipmentId || synthetic || !sensorId || !slotId) throw new Error("연결된 실물 초음파 센서가 없습니다.");
  const result = await monitoringRequest(sessionsPath(source), {
    method: "POST", body: JSON.stringify({ sensor_id: String(sensorId), slot_id: String(slotId) }),
  });
  return result?.data ?? result;
}

export async function deleteListenSession(id, source) {
  try {
    await monitoringRequest(`${sessionsPath(source)}/${encodeURIComponent(id)}`, { method: "DELETE", keepalive: true });
  } catch (error) {
    if (error.status !== 404 && error.status !== 410) throw error;
  }
}

export function listenStreamUrl(session, base = monitoringApiBase) {
  const path = session.ws_url;
  if (!path || typeof path !== "string") throw new Error("청취 연결 주소를 받지 못했습니다.");
  const api = new URL(base + "/", globalThis.location?.origin);
  const url = new URL(path, api);
  if (url.protocol === "https:") url.protocol = "wss:";
  if (url.protocol === "http:") url.protocol = "ws:";
  if (url.host !== api.host || url.username || url.password || url.protocol !== (api.protocol === "https:" ? "wss:" : "ws:")) {
    throw new Error("청취 연결 주소를 확인할 수 없습니다.");
  }
  return url.href;
}

// Decode only explicitly described, interleaved PCM. Do not infer format from a sensor ID.
export function pcmBuffer(context, data, descriptor) {
  const { format, encoding, sample_rate_hz, sample_rate, channels } = descriptor;
  const rate = Number(sample_rate_hz ?? sample_rate), count = Number(channels);
  if (!["PCM_S16LE", "S16LE"].includes(String(encoding ?? format).toUpperCase())
    || !Number.isInteger(rate) || rate < 8000 || rate > 96000 || ![1, 2].includes(count)) {
    throw new Error("초음파 음원 형식을 확인할 수 없습니다.");
  }
  const length = data.byteLength / (2 * count);
  if (!Number.isInteger(length) || !length || length > rate * 2) throw new Error("초음파 음원 데이터가 올바르지 않습니다.");
  const input = new DataView(data), output = context.createBuffer(count, length, rate);
  for (let channel = 0; channel < count; channel++) {
    const values = output.getChannelData(channel);
    for (let i = 0; i < length; i++) values[i] = input.getInt16((i * count + channel) * 2, true) / 32768;
  }
  return output;
}

export function startListening(source, notify, {
  context = new AudioContext(), create = createListenSession, remove = deleteListenSession,
  connect = (session) => new WebSocket(listenStreamUrl(session)),
} = {}) {
  const gain = context.createGain();
  gain.connect(context.destination);
  let sessionId, socket, timeout, closing, cancelWait, stopped = false, nextTime = 0, playing = false;
  const setVolume = (value) => { gain.gain.value = value; };
  const watch = () => {
    clearTimeout(timeout);
    timeout = setTimeout(() => stop(new Error("초음파 음원이 수신되지 않습니다.")), 15000);
  };
  function stop(reason) {
    if (stopped) return closing;
    stopped = true;
    clearTimeout(timeout);
    cancelWait?.();
    gain.disconnect?.();
    socket?.close();
    context.close().catch(() => {});
    notify("stopping");
    // Keep the POST response even after a quick stop so its session can be released.
    closing = opened.then(async () => {
      if (sessionId) await remove(sessionId, source);
    }).then(() => notify("idle", reason), (error) => notify("idle", error));
    return closing;
  }
  const opened = (async () => {
    await context.resume();
    if (stopped) return;
    // DELETE can finish before the device releases its lease. Never retry an ambiguous POST failure.
    let result;
    for (let attempt = 0; !stopped; attempt++) {
      try {
        result = await create(source);
        break;
      } catch (error) {
        const busy = error.status === 409 && (error.fields?.some?.((field) => field.path === "owner")
          || error.message === "Physical audio lease is in use");
        if (stopped || !busy || attempt >= releaseDelays.length) throw error;
        await new Promise((resolve) => {
          const timer = setTimeout(resolve, releaseDelays[attempt]);
          cancelWait = () => { clearTimeout(timer); resolve(); };
        });
        cancelWait = null;
      }
    }
    if (!result && stopped) return;
    const session = result.session ?? result;
    sessionId = session.session_id ?? session.id ?? session.sessionId;
    if (!sessionId) throw new Error("청취 세션을 확인할 수 없습니다.");
    if (stopped) return;
    if ((session.sensor_id != null && String(session.sensor_id) !== String(source.sensorId))
      || (session.slot_id != null && String(session.slot_id) !== String(source.slotId))) {
      throw new Error("선택한 센서와 청취 세션이 일치하지 않습니다.");
    }
    const descriptor = session.pcm;
    if (!descriptor?.encoding || !descriptor.sample_rate_hz || !descriptor.channels) throw new Error("초음파 음원 형식이 누락됐습니다.");
    socket = connect(session);
    socket.binaryType = "arraybuffer";
    timeout = setTimeout(() => stop(new Error("초음파 청취 연결 시간이 초과됐습니다.")), 5000);
    socket.onopen = () => { if (!stopped) watch(); };
    socket.onmessage = ({ data }) => {
      if (stopped) return;
      try {
        if (typeof data === "string") {
          const message = JSON.parse(data);
          if (message.type === "error") throw new Error("초음파 음원을 수신하지 못했습니다.");
          if (message.type === "ended") return stop();
          if (message.type === "discontinuity") notify("discontinuity");
          return;
        }
        const buffer = pcmBuffer(context, data, descriptor);
        watch();
        const node = context.createBufferSource();
        node.buffer = buffer;
        node.connect(gain);
        // Buffer initial network jitter, then resume promptly after missing samples.
        if (nextTime <= context.currentTime) nextTime = context.currentTime + (playing ? .035 : .2);
        node.start(nextTime);
        nextTime += buffer.duration;
        if (!playing) { playing = true; notify("playing"); }
      } catch (error) { void stop(error); }
    };
    socket.onerror = () => stop(new Error("초음파 청취 연결에 실패했습니다."));
    socket.onclose = (event) => stop(event.wasClean ? null : new Error("초음파 청취 연결이 끊겼습니다."));
  })().catch((error) => { if (!stopped) void stop(error); });
  return { stop, setVolume };
}
