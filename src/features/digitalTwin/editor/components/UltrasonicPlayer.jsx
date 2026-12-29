import { useContext, useEffect, useRef, useState } from "react";
import { startListening } from "../api/ultrasonicListening.js";
import { UltrasonicContext } from "../store/ultrasonicContext.js";
import { isFreshMeasurement } from "../model/monitoringContract.js";
import { connectionFor } from "../model/sensorConnections.js";
import { getSensorCapabilities } from "../model/equipmentDetailModel.js";
import { ultrasonicPlacement } from "../model/ultrasonicPlacement.js";
import styles from "./MonitoringRoiWorkspace.module.css";

function listeningError(error) {
  const message = error.status === 503 ? "청취 서버를 사용할 수 없습니다. 잠시 후 다시 시도해 주세요."
    : [401, 403].includes(error.status) ? "청취 권한을 확인해 주세요."
      : error.status === 409 ? "이미 사용 중인 청취 세션을 확인해 주세요."
        : error.status || error.name !== "Error" ? "초음파 청취 연결을 확인해 주세요." : error.message;
  return error.requestId ? `${message} (요청 ID ${error.requestId})` : message;
}

function sensorStatus(row, liveStatus) {
  if (row.connection?.dataSource === "DEMO") return "시뮬레이션 센서";
  if (!row.serverSensorId) return "서버 연결 미설정";
  if (liveStatus === "ERROR") return "연결 오류";
  if (liveStatus === "CONNECTING" || liveStatus === "RECONNECTING") return "확인 중";
  if (!row.source) return liveStatus === "UNMAPPED" ? "설비 매핑 대기" : "청취 채널 대기";
  const status = String(row.source.status ?? "").toUpperCase();
  if (["OFFLINE", "DISCONNECTED", "UNAVAILABLE"].includes(status)) return "연결 끊김";
  if (["ONLINE", "CONNECTED", "ACTIVE", "READY"].includes(status)) return "연결됨";
  return "채널 확인됨";
}

function Player({ row, now, liveStatus }) {
  const [status, setStatus] = useState("idle");
  const [error, setError] = useState("");
  const [volume, setVolume] = useState(.8);
  const [muted, setMuted] = useState(false);
  const player = useRef(null);
  const source = row.source;
  const disconnected = ["OFFLINE", "DISCONNECTED", "UNAVAILABLE"].includes(String(source?.status ?? "").toUpperCase());
  const canListen = Boolean(source?.slotId) && !disconnected && liveStatus !== "ERROR";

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
    if (!canListen) return;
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
  const latest = source?.readings?.[0];
  return <section className={styles.audioPlayback} aria-label={`${row.name} 초음파 센서 청취`}>
    <div className={styles.audioSensorHeading}><strong>{row.name}</strong><span role="status">{sensorStatus(row, liveStatus)}</span></div>
    <div className={styles.audioSignal}><span>센서 측정값</span>
      {Number.isFinite(latest?.value) && isFreshMeasurement(latest, now) ? <strong>{latest.value.toFixed(1)} <small>{latest.unit}</small></strong> : <small>측정값 없음</small>}
    </div>
    {!canListen && <p className={styles.hint}>{row.serverSensorId ? "서버 청취 채널을 확인할 수 없습니다." : "센서 연결 설정이 없어 청취할 수 없습니다."}</p>}
    <button type="button" disabled={!canListen || status === "stopping"} aria-pressed={status !== "idle"} onClick={toggle}>
      {{ idle: "소리 듣기", starting: "연결 취소", playing: "듣기 중지", stopping: "종료 중" }[status]}
    </button>
    <label>볼륨 · {muted ? "음소거" : `${Math.round(volume * 100)}%`}
      <input aria-label="초음파 볼륨" type="range" min="0" max="1" step="0.05" value={volume} disabled={!canListen} onChange={(event) => setVolume(Number(event.target.value))} />
    </label>
    <button type="button" disabled={!canListen} aria-pressed={muted} onClick={() => setMuted(!muted)}>{muted ? "음소거 해제" : "음소거"}</button>
    {error && <p role="alert" className={styles.error}>{error}</p>}
  </section>;
}

export default function UltrasonicPlayer({ equipmentId, sensors = [], equipment, spaces = [], spaceRequired = false, targetSelected = false, selectedSpaceKey = null, spaceLabel = "" }) {
  const live = useContext(UltrasonicContext);
  const [selected, setSelected] = useState("");
  const sources = live?.snapshot?.audioSources?.filter((entry) => entry.equipmentId === equipmentId) ?? [];
  const sourceById = new Map(sources.map((source) => [String(source.sensorId), source]));
  const bindings = sensors.filter((sensor) => getSensorCapabilities(sensor).includes("ULTRASONIC")
    && (sensor.equipmentIds?.includes(equipmentId) || sensor.equipmentId === equipmentId));
  const scopedBindings = spaceRequired
    ? bindings.filter((sensor) => ultrasonicPlacement(sensor, equipment, spaces)?.physicalKey === selectedSpaceKey)
    : bindings;
  const rows = scopedBindings.map((sensor) => {
    const connection = connectionFor(sensor, "ULTRASONIC");
    const serverSensorId = connection?.serverSensorId == null ? "" : String(connection.serverSensorId);
    return { key: `binding:${sensor.id}`, name: sensor.name?.trim() || "초음파 센서", connection, serverSensorId,
      source: serverSensorId ? sourceById.get(serverSensorId) : null };
  });
  const configuredIds = new Set(rows.map((row) => row.serverSensorId).filter(Boolean));
  for (const source of spaceRequired ? [] : sources) {
    const serverSensorId = String(source.sensorId);
    if (!configuredIds.has(serverSensorId)) rows.push({ key: `server:${serverSensorId}`, name: source.name || `초음파 센서 ${serverSensorId}`,
      connection: { serverSensorId }, serverSensorId, source });
  }
  const selectedRow = rows.find((item) => item.key === selected);
  const availableRow = rows.find((item) => item.source?.slotId
    && !["OFFLINE", "DISCONNECTED", "UNAVAILABLE"].includes(String(item.source.status ?? "").toUpperCase()));
  const row = selectedRow ?? availableRow ?? rows[0];

  if (spaceRequired && !targetSelected) return <p className={styles.hint} role="status">청취할 3D 위치나 관심 영역을 선택하세요.</p>;
  if (spaceRequired && !selectedSpaceKey) return <p className={styles.hint} role="status">선택 위치가 등록된 내부 공간에 없습니다.</p>;
  if (!row) return <p className={styles.hint} role="status">
    {live?.status === "ERROR" ? "센서 정보를 불러오지 못했습니다." : live?.status === "CONNECTING" ? "센서 확인 중" : spaceRequired ? "선택 공간에 등록된 초음파 센서가 없습니다." : "설비에 등록된 초음파 센서가 없습니다."}
  </p>;
  return <>
    {spaceRequired && spaceLabel && <p className={styles.audioSpaceStatus} role="status">청취 공간 · {spaceLabel}</p>}
    <label className={styles.audioSourceLabel}>청취 센서
      <select aria-label="청취 센서" value={row.key} onChange={(event) => setSelected(event.target.value)}>
        {rows.map((item) => <option key={item.key} value={item.key}>{item.name} · {sensorStatus(item, live?.status)}</option>)}
      </select>
    </label>
    <Player key={JSON.stringify([row.key, row.source?.uid, row.source?.slotId, row.source?.sensorId])} row={row} now={live?.now} liveStatus={live?.status} />
  </>;
}
