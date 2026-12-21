import { useContext, useEffect, useRef, useState } from "react";
import { startListening } from "../api/ultrasonicListening.js";
import { UltrasonicContext } from "../store/ultrasonicContext.js";
import { isFreshMeasurement } from "../model/monitoringContract.js";
import styles from "./MonitoringRoiWorkspace.module.css";

function listeningError(error) {
  const message = error.status === 503 ? "청취 서버를 사용할 수 없습니다. 잠시 후 다시 시도해 주세요."
    : [401, 403].includes(error.status) ? "청취 권한을 확인해 주세요."
      : error.status === 409 ? "이미 사용 중인 청취 세션을 확인해 주세요."
        : error.status || error.name !== "Error" ? "초음파 청취 연결을 확인해 주세요." : error.message;
  return error.requestId ? `${message} (요청 ID ${error.requestId})` : message;
}

function Player({ source, now }) {
  const [status, setStatus] = useState("idle");
  const [error, setError] = useState("");
  const [volume, setVolume] = useState(.8);
  const [muted, setMuted] = useState(false);
  const player = useRef(null);
  useEffect(() => {
    const stop = () => { void player.current?.stop(); };
    window.addEventListener("pagehide", stop);
    return () => {
      window.removeEventListener("pagehide", stop);
      const current = player.current;
      player.current = null;
      void current?.stop();
    };
  }, []);
  useEffect(() => { player.current?.setVolume(muted ? 0 : volume); }, [volume, muted]);

  function toggle() {
    if (player.current) { void player.current.stop(); return; }
    setError("");
    try {
      setStatus("starting");
      const current = startListening(source, (next, issue) => {
        if (issue) console.error("[ULTRASONIC_LISTEN]", issue.requestInfo ?? issue);
        if (player.current !== current) return;
        setStatus(next);
        if (issue) setError(listeningError(issue));
        if (next === "idle") player.current = null;
      });
      player.current = current;
      current.setVolume(muted ? 0 : volume);
    } catch {
      setStatus("idle");
      setError("이 브라우저에서 음원을 재생할 수 없습니다.");
    }
  }
  const latest = source.readings[0];
  return <div className={styles.audioPlayback}>
    <strong>{source.synthetic ? "합성 시험 데이터 · 초음파" : "초음파 센서"}</strong>
    <span>{source.name}</span>
    {source.status !== "ONLINE" && status === "idle" && <small>센서 연결 상태를 확인해 주세요.</small>}
    <div className={styles.audioSignal}><span>센서 측정값</span>
      {isFreshMeasurement(latest, now) ? <strong>{latest.value.toFixed(1)} <small>dB</small></strong> : <small>측정값 없음</small>}
    </div>
    <button type="button" disabled={status === "stopping"} aria-pressed={status !== "idle"} onClick={toggle}>
      {{ idle: "소리 듣기", starting: "연결 취소", playing: "듣기 중지", stopping: "종료 중" }[status]}
    </button>
    <label>볼륨 · {muted ? "음소거" : `${Math.round(volume * 100)}%`}
      <input aria-label="초음파 볼륨" type="range" min="0" max="1" step="0.05" value={volume} onChange={(event) => setVolume(Number(event.target.value))} />
    </label>
    <button type="button" aria-pressed={muted} onClick={() => setMuted(!muted)}>{muted ? "음소거 해제" : "음소거"}</button>
    {error && <p role="alert" className={styles.error}>{error}</p>}
  </div>;
}

export default function UltrasonicPlayer({ equipmentId }) {
  const live = useContext(UltrasonicContext);
  const [selected, setSelected] = useState("");
  const sources = live?.snapshot?.audioSources?.filter((entry) => entry.equipmentId === equipmentId) ?? [];
  const source = sources.find((item) => item.sensorId === selected) ?? sources[0];
  if (!source || live.status === "ERROR") return <p className={styles.hint} role="status">
    {live?.status === "ERROR" ? "센서 정보를 불러오지 못했습니다." : live?.status === "CONNECTING" ? "센서 확인 중" : "연결된 초음파 센서가 없습니다."}
  </p>;
  return <>
    {sources.length > 1 && <select aria-label="청취 센서" value={source.sensorId} onChange={(event) => setSelected(event.target.value)}>
      {sources.map((item) => <option key={item.sensorId} value={item.sensorId}>{item.name}</option>)}
    </select>}
    <Player key={JSON.stringify([source.uid, source.slotId, source.sensorId])} source={source} now={live.now} />
  </>;
}
