import { projectApiBase, projectRequest } from "../../../portal/projects/projectConfigurationApi.js";

export function createListenSession({ uid, sensorId, slotId }) {
  if (!uid || !sensorId || !slotId) throw new Error("연결된 초음파 센서가 없습니다.");
  return projectRequest(`/enclosures/${encodeURIComponent(uid)}/listen-sessions`, {
    method: "POST", timeout: 15000, body: JSON.stringify({ sensor_id: sensorId, slot_id: slotId }),
  });
}

export async function deleteListenSession(id) {
  try {
    await projectRequest(`/listen-sessions/${encodeURIComponent(id)}`, { method: "DELETE", keepalive: true, timeout: 10000 });
  } catch (error) {
    if (error.status !== 404 && error.status !== 410) throw error;
  }
}

export function listenStreamUrl(session, base = projectApiBase) {
  const path = session.ws_url ?? session.websocket_url ?? session.audio_url;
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
  let sessionId, socket, timeout, closing, stopped = false, nextTime = 0, playing = false;
  const setVolume = (value) => { gain.gain.value = value; };
  const watch = () => {
    clearTimeout(timeout);
    timeout = setTimeout(() => stop(new Error("초음파 음원이 수신되지 않습니다.")), 15000);
  };
  function stop(reason) {
    if (stopped) return closing;
    stopped = true;
    clearTimeout(timeout);
    socket?.close();
    context.close().catch(() => {});
    notify("stopping");
    // Keep the POST response even after a quick stop so its session can be released.
    closing = opened.then(async () => {
      if (sessionId) await remove(sessionId);
    }).then(() => notify("idle", reason), (error) => notify("idle", error));
    return closing;
  }
  const opened = (async () => {
    await context.resume();
    if (stopped) return;
    const result = await create(source);
    const session = result.session ?? result;
    sessionId = session.session_id ?? session.id ?? session.sessionId;
    if (!sessionId) throw new Error("청취 세션을 확인할 수 없습니다.");
    if (stopped) return;
    if ((session.sensor_id != null && String(session.sensor_id) !== String(source.sensorId))
      || (session.slot_id != null && String(session.slot_id) !== String(source.slotId))) {
      throw new Error("선택한 센서와 청취 세션이 일치하지 않습니다.");
    }
    let descriptor = session.pcm ?? session.audio ?? session;
    socket = connect(session);
    socket.binaryType = "arraybuffer";
    watch();
    socket.onmessage = ({ data }) => {
      if (stopped) return;
      try {
        if (typeof data === "string") {
          const message = JSON.parse(data);
          if (message.type === "error") throw new Error("초음파 음원을 수신하지 못했습니다.");
          if (message.type === "ended") return stop();
          if (message.pcm || message.audio || message.sample_rate_hz || message.sample_rate) {
            descriptor = message.pcm ?? message.audio ?? message;
          }
          return;
        }
        const buffer = pcmBuffer(context, data, descriptor);
        watch();
        if (nextTime > context.currentTime + 1) return;
        const node = context.createBufferSource();
        node.buffer = buffer;
        node.connect(gain);
        if (nextTime <= context.currentTime) nextTime = context.currentTime + .06;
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
