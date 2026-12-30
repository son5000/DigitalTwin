import { useContext, useEffect, useRef, useState } from "react";
import { startListening } from "../api/ultrasonicListening.js";
import { UltrasonicContext } from "../store/ultrasonicContext.js";
import styles from "./MonitoringRoiWorkspace.module.css";

function listeningError(error) {
  const message = error.status === 503 ? "청취 서버를 사용할 수 없습니다. 잠시 후 다시 시도해 주세요."
    : [401, 403].includes(error.status) ? "청취 권한을 확인해 주세요."
      : error.status === 409 ? "이미 사용 중인 청취 세션을 확인해 주세요."
        : error.status || error.name !== "Error" ? "초음파 청취 연결을 확인해 주세요." : error.message;
  return error.requestId ? `${message} (요청 ID ${error.requestId})` : message;
}

export default function UltrasonicPlayer({ equipmentId, sensor }) {
  const live = useContext(UltrasonicContext);
  const source = live?.snapshot?.audioSources?.find((entry) => entry.equipmentId === equipmentId
    && !entry.synthetic && !sensor?.synthetic && String(entry.sensorId) === sensor?.serverSensorId);
  const projectId = live?.snapshot?.projectId;
  const key = JSON.stringify([projectId, equipmentId, sensor?.id, source?.sensorId, source?.slotId]);
  return <Player key={key} source={source} projectId={projectId} />;
}

function Player({ source, projectId }) {
  const [status, setStatus] = useState("idle");
  const [error, setError] = useState("");
  const [volume, setVolume] = useState(.8);
  const [muted, setMuted] = useState(false);
  const player = useRef(null);
  const [gap, setGap] = useState(false);
  const disconnected = ["OFFLINE", "DISCONNECTED", "UNAVAILABLE"].includes(String(source?.status ?? "").toUpperCase());
  const canListen = Boolean(projectId && source?.slotId) && !disconnected;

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
    if (!canListen) return;
    setGap(false);
    setError("");
    try {
      setStatus("starting");
      const current = startListening({ ...source, projectId }, (next, issue) => {
        if (player.current !== current) return;
        if (next === "discontinuity") { setGap(true); return; }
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
  return <section className={styles.audioPlayback} aria-label="초음파 실시간 청취">
    <button type="button" disabled={(!canListen && status === "idle") || status === "stopping"} aria-pressed={status !== "idle"} onClick={toggle}>
      {{ idle: "실시간 청취", starting: "연결 취소", playing: "청취 중지", stopping: "종료 중" }[status]}
    </button>
    {status === "idle" && !canListen && <p className={styles.hint} role="status">
      {disconnected ? "초음파 센서 연결 끊김" : "실물 센서의 청취 슬롯 확인 대기"}
    </p>}
    {gap && (status === "playing" || status === "starting") && <p className={styles.hint} role="status">일부 음원 누락</p>}
    <label>볼륨 · {muted ? "음소거" : `${Math.round(volume * 100)}%`}
      <input aria-label="초음파 볼륨" type="range" min="0" max="1" step="0.05" value={volume} onChange={(event) => setVolume(Number(event.target.value))} />
    </label>
    <button type="button" aria-pressed={muted} onClick={() => setMuted(!muted)}>{muted ? "음소거 해제" : "음소거"}</button>
    {error && <p role="alert" className={styles.error}>{error}</p>}
  </section>;
}
