import { useEffect, useEffectEvent, useRef, useState } from "react";
import { createListeningRequest } from "../api/monitoringClient.js";
import { demoAudioBlob } from "../model/monitoringDemo.js";

// Preload one WAV. Its waveform is playback PCM, separate from the sensor's original FFT.
async function prepareClip(clip, signal, decoder) {
  if (decoder.nativeOnly) return clip;
  let response;
  try {
    response = await fetch(clip.url, { signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]), cache: "no-store" });
  } catch (error) {
    // Some media hosts allow <audio> but do not allow JS to access the bytes.
    if (signal.aborted || error.name !== "TypeError") throw error;
    decoder.nativeOnly = true;
    return clip;
  }
  if (!response.ok) throw new Error(`음원을 불러오지 못했습니다 (${response.status}).`);
  const blob = await response.blob();
  let waveform;
  if (decoder.enabled && typeof OfflineAudioContext !== "undefined") {
    try {
      decoder.context ??= new OfflineAudioContext(1, 1, 48000);
      const buffer = await decoder.context.decodeAudioData(await blob.arrayBuffer());
      waveform = { samples: Array.from(buffer.getChannelData(0).subarray(0, 512)), sampleRateHz: buffer.sampleRate };
    } catch { /* Native playback can still support this media format. */ }
  }
  signal.throwIfAborted();
  return { ...clip, url: URL.createObjectURL(blob), waveform };
}

function release(clip) {
  if (clip?.url.startsWith("blob:")) URL.revokeObjectURL(clip.url);
}

export function useListeningAudio({ enabled, demo, autoPlay = false, projectId, equipmentId, sensorIds, selection, model, retry = 0 }) {
  const [state, setState] = useState({});
  const session = useRef(null);
  const key = enabled ? JSON.stringify([demo, projectId, equipmentId, sensorIds, selection, model?.version, retry]) : null;
  const open = useEffectEvent((signal) => {
    if (!sensorIds.length) throw Object.assign(new Error("선택 공간에 청취 가능한 실물 초음파 센서가 없습니다."), { retryable: false });
    return createListeningRequest(projectId, equipmentId, selection.type === "DEVICE_ANGLE" ? selection : { ...selection, model }, sensorIds, signal);
  });
  useEffect(() => {
    if (!key) return;
    const controller = new AbortController();
    const { signal } = controller;
    const decoder = { enabled: !autoPlay };
    let current, next, request, timer, busy = false, ended = false, wanted = autoPlay;
    let lastTime = -Infinity, lastId, failures = 0, error = "";
    function publish() {
      if (!signal.aborted) setState({ key, audio: current, playing: wanted, error });
    }
    function advance() {
      release(current);
      current = next;
      next = null;
      ended = false;
      publish();
    }
    function schedule(ms) {
      clearTimeout(timer);
      if (!demo && !next && !signal.aborted && (wanted || !current)) timer = setTimeout(load, ms);
    }
    async function load() {
      if (busy || signal.aborted || next) return;
      busy = true;
      try {
        request ??= open(signal);
        const clip = await request();
        if (signal.aborted) return;
        const pcm = clip.pcmContinuity;
        const time = Date.parse(clip.measuredAt);
        const id = pcm?.streamId && pcm.sampleEnd != null ? `${pcm.streamId}:${pcm.sampleEnd}` : clip.measuredAt ?? clip.url;
        if (id === lastId || time < lastTime) {
          schedule(450);
          return;
        }
        const prepared = await prepareClip(clip, signal, decoder);
        if (signal.aborted) { release(prepared); return; }
        lastId = id;
        if (Number.isFinite(time)) lastTime = time;
        failures = 0;
        error = "";
        next = prepared;
        if (!current || (ended && wanted)) advance();
        else publish();
      } catch (issue) {
        if (signal.aborted) return;
        const retryable = issue.retryable !== false && ![400, 401, 403, 404, 422].includes(issue.status);
        failures++;
        if (!retryable || !current || failures > 1) {
          error = issue.fields?.some?.((field) => field.path === "owner")
            ? "다른 청취 세션이 사용 중입니다. 자동으로 다시 연결합니다." : issue.message;
        }
        if (!retryable) wanted = false;
        publish();
        if (retryable) schedule(Math.min(5000, failures * 1000));
      } finally { busy = false; }
    }
    session.current = {
      play() {
        wanted = true;
        error = "";
        publish();
        if (ended && next) advance();
        else schedule(ended ? 0 : 600);
      },
      pause(message = "") {
        wanted = false;
        clearTimeout(timer);
        error = message;
        publish();
      },
      end() {
        ended = true;
        if (!wanted) return;
        if (next) advance();
        else if (!busy && !failures) schedule(0);
      },
      get wanted() { return wanted; },
      get ended() { return ended; },
    };
    queueMicrotask(() => {
      if (signal.aborted) return;
      if (demo) {
        current = { url: URL.createObjectURL(demoAudioBlob()) };
        publish();
      } else void load();
    });
    return () => {
      controller.abort();
      clearTimeout(timer);
      session.current = null;
      release(current);
      release(next);
    };
  }, [key, autoPlay, demo]);

  const visible = key && state.key === key;
  return { audio: visible ? state.audio : null, error: visible ? state.error : "",
    playerProps: {
      loop: demo,
      continuous: Boolean(visible && state.playing),
      onPlay: () => session.current?.play(),
      onPauseRequest: () => session.current?.pause(),
      onResumeRequest: () => {
        if (!session.current?.ended) return false;
        session.current.play();
        return true;
      },
      onEnded: () => session.current?.end(),
      onCanPlay: (event) => {
        const player = event.currentTarget;
        const active = session.current;
        if (!active?.wanted || !player.paused || active.ended) return;
        void player.play().catch((issue) => {
          if (issue.name === "NotAllowedError" && session.current === active) active.pause("재생 버튼을 눌러 청취를 시작하세요.");
        });
      },
      onError: () => session.current?.pause("음원을 재생할 수 없습니다."),
    } };
}
