import { useContext, useEffect, useMemo, useRef, useState } from "react";
import { loadAudioReadiness, requestPointAudio } from "../api/monitoringClient";
import AudioPlayer from "./AudioPlayer.jsx";
import { UltrasonicSpectrum } from "./GeneralObservationDashboard.jsx";
import { UltrasonicContext } from "../store/ultrasonicContext.js";
import { isFreshMeasurement } from "../model/monitoringContract.js";
import { getEquipmentCoordinateFrame, modelToReference, modelToScanSlot, scanSlotForModelPosition, scanSlotFrame } from "../model/equipmentCoordinateFrame.js";
import { roiAudioSelection } from "../model/roiMonitoring.js";
import { isObservationRoi, roiToObservationPoint } from "../model/roiMonitoring.js";
import { observationReadings } from "../model/observationReadings.js";
import { referenceSpaces } from "../model/sensorReference.js";
import { listeningSensorIds, ultrasonicSensorsAtPosition, ultrasonicSensorsForEquipment } from "../model/ultrasonicListeningTarget.js";
import { demoAudioBlob } from "../model/monitoringDemo.js";
import ViewerThermalPreview from "./ViewerThermalPreview.jsx";
import ViewerPanelCloseButton from "./ViewerPanelCloseButton.jsx";
import styles from "./MonitoringRoiWorkspace.module.css";

const STATUS = { UNMAPPED: "설비·함체 매핑 필요", DISCONNECTED: "서버 미연결", CONNECTING: "연결 중", CONNECTED: "수신 중", RECONNECTING: "재연결 중", ERROR: "연결 오류", DEMO: "수신 중" };
const measuredTime = (value) => value && Number.isFinite(Date.parse(value)) ? new Date(value).toLocaleString("ko-KR") : "수신 전";

function SensorSpectra({ equipmentId, sensorIds }) {
  const live = useContext(UltrasonicContext);
  const sources = live?.snapshot?.audioSources ?? [];
  return sources.map((source) => {
    if (source.equipmentId !== equipmentId || (sensorIds && !sensorIds.includes(String(source.sensorId)))) return null;
    // Keep the FFT, level and timestamp from one sample, even when a newer row only has a level.
    const sample = source.readings?.find(({ spectrum }) => {
      const bins = Array.isArray(spectrum) ? spectrum : spectrum?.bins;
      return Array.isArray(bins) && bins.length;
    }) ?? source.readings?.[0];
    if (!sample) return null;
    const name = source.name || `초음파 센서 ${source.sensorId}`;
    const fresh = live.status === "CONNECTED" && isFreshMeasurement(sample, live.now);
    const directions = (source.directions ?? []).filter((item) => isFreshMeasurement(item, live.now));
    return <section className={styles.sensorSpectrum} key={source.sensorId} aria-label={`${name} 측정 결과`}>
      <div><strong>{name}</strong>
        {Number.isFinite(sample.value) && <b>{sample.value.toFixed(1)} <small>{sample.unit}</small></b>}
      </div>
      <time dateTime={sample.measuredAt}>{fresh ? "측정" : "이전 측정"} · {measuredTime(sample.measuredAt)}</time>
      {fresh && directions.length > 0 && <small>{directions.every((d) => d.angleMeaning === "SOURCE_DOA") ? "음원 방향" : "스캔 방향"} {directions.map((d) => `${d.bearingDeg}°`).join(", ")} · 위치 추정</small>}
      <UltrasonicSpectrum reading={sample} />
    </section>;
  });
}

function ThermalMetrics({ summary }) {
  if (!summary) return <p className={styles.hint}>온도 데이터 수신 대기</p>;
  return <dl className={styles.thermalMetrics}>
    <div><dt>최저</dt><dd>{summary.min.toFixed(1)}<small> ℃</small></dd></div>
    <div><dt>평균</dt><dd>{summary.average.toFixed(1)}<small> ℃</small></dd></div>
    <div><dt>최고</dt><dd>{summary.max.toFixed(1)}<small> ℃</small></dd></div>
  </dl>;
}

function ThermalHistoryChart({ history = [] }) {
  if (!history.length) return <p className={styles.hint}>수신된 온도 기록이 없습니다.</p>;
  const values = history.flatMap((row) => [row.min, row.average, row.max]).filter(Number.isFinite);
  if (!values.length) return null;
  const low = Math.floor(Math.min(...values) - 1), high = Math.ceil(Math.max(...values) + 1);
  const y = (value) => 110 - (value - low) / Math.max(1, high - low) * 88;
  const x = (index) => history.length === 1 ? 175 : 30 + index / (history.length - 1) * 290;
  const line = (key) => history.map((row, index) => `${index ? "L" : "M"}${x(index)},${y(row[key]).toFixed(1)}`).join(" ");
  return <div className={styles.thermalChart}>
    <div className={styles.thermalChartLegend}><span>최저</span><span>평균</span><span>최고</span></div>
    <svg viewBox="0 0 340 140" role="img" aria-label={`온도 변화 기록 ${history.length}건, 최저·평균·최고 온도`}>
      <path d="M30 22 H320 M30 66 H320 M30 110 H320" className={styles.thermalChartGrid} />
      <text x="25" y="25" textAnchor="end">{high}°</text><text x="25" y="113" textAnchor="end">{low}°</text>
      <path d={line("min")} className={styles.thermalChartMin} /><path d={line("average")} className={styles.thermalChartAverage} /><path d={line("max")} className={styles.thermalChartMax} />
      {history.length === 1 && <><circle cx="175" cy={y(history[0].min)} r="3" className={styles.thermalChartDotMin} /><circle cx="175" cy={y(history[0].average)} r="3" className={styles.thermalChartDotAverage} /><circle cx="175" cy={y(history[0].max)} r="3" className={styles.thermalChartDotMax} /></>}
      <text x="30" y="133">{new Date(history[0].timestamp).toLocaleTimeString("ko-KR")}</text>
      {history.length > 1 && <text x="320" y="133" textAnchor="end">{new Date(history.at(-1).timestamp).toLocaleTimeString("ko-KR")}</text>}
    </svg>
    {history.length === 1 && <small className={styles.hint}>현재 기록 1건 · 새 데이터가 들어오면 변화가 이어집니다.</small>}
  </div>;
}

export default function MonitoringDataPanel({ section = "AUDIO", equipment, projectId, equipmentId, telemetry, opacity, setOpacity, point, picking, setPicking, layerError, model, sensorView, availability, thermalReadouts = [], thermalHistory = {}, hiddenThermalCameraIds = [], onThermalCameraVisibilityChange, rois, readings = [], sensors = [], onSimulationTargetChange, onRoiSelect, onAlarmConfirmed, onClose }) {
  const [source, setSource] = useState("ROI");
  const [roiId, setRoiId] = useState("");
  const [deviceSensorId, setDeviceSensorId] = useState("");
  const [audioReadiness, setAudioReadiness] = useState(null);
  const [audio, setAudio] = useState(null);
  const [listening, setListening] = useState(true);
  const [retry, setRetry] = useState(0);
  const [volume, setVolume] = useState(.8);
  const [muted, setMuted] = useState(false);
  const [error, setError] = useState("");
  const [confirmingId, setConfirmingId] = useState(null);
  const alarmListRef = useRef(null);
  const [detailCameraId, setDetailCameraId] = useState(null);
  const detailRef = useRef(null);
  const audioRef = useRef(null), queuedAudio = useRef(null), requestSequence = useRef(0);
  const audioRois = useMemo(() => rois.filter((roi) => isObservationRoi(roi) && (roi.measurements ?? []).some((item) => item.metric === "GENERAL")), [rois]);
  const selectedRoi = audioRois.find((roi) => roi.id === roiId);
  const detailCamera = thermalReadouts.find((item) => item.id === detailCameraId);
  useEffect(() => {
    const dialog = detailRef.current;
    if (detailCameraId && detailCamera && !dialog?.open) dialog?.showModal();
    else if ((!detailCameraId || !detailCamera) && dialog?.open) dialog.close();
  }, [detailCameraId, detailCamera]);
  const coordinateFrame = useMemo(() => getEquipmentCoordinateFrame(equipment), [equipment]);
  const referencePoint = useMemo(() => {
    if (!point) return point;
    const slot = scanSlotForModelPosition(equipment, point.position);
    return { ...point,
      ...(coordinateFrame ? { schemaVersion: 2, coordinateFrame, position: Object.values(modelToReference(point.position, coordinateFrame)) } : {}),
      ...(slot ? { scanSlot: { side: slot.side, index: slot.index }, slotFrame: scanSlotFrame(equipment, slot),
        slotPosition: Object.values(modelToScanSlot(point.position, slot)) } : {}) };
  }, [point, coordinateFrame, equipment]);
  const selection = useMemo(() => source === "ROI" ? selectedRoi ? roiAudioSelection(selectedRoi, equipment) : null
    : source === "DEVICE_ANGLE" ? deviceSensorId ? { type: "DEVICE_ANGLE", angleDeg: 0 } : null : referencePoint,
  [source, selectedRoi, equipment, referencePoint, deviceSensorId]);
  const audioTargetPosition = source === "ROI" ? selectedRoi?.surface?.center : source === "SURFACE" ? point?.position : null;
  const enclosureSpaces = useMemo(() => referenceSpaces(equipment), [equipment]);
  const audioSensors = useMemo(() => ultrasonicSensorsAtPosition(sensors, equipment, equipmentId, audioTargetPosition),
    [sensors, equipment, equipmentId, audioTargetPosition]);
  const deviceAudioSensors = useMemo(() => ultrasonicSensorsForEquipment(sensors, equipment, equipmentId)
    .filter((sensor) => !sensor.synthetic && sensor.serverSensorId), [sensors, equipment, equipmentId]);
  const selectedDeviceSensor = deviceAudioSensors.find((sensor) => sensor.id === deviceSensorId);
  const audioSensorIds = useMemo(() => source === "DEVICE_ANGLE" ? listeningSensorIds(selectedDeviceSensor ? [selectedDeviceSensor] : [])
    : listeningSensorIds(audioSensors), [source, selectedDeviceSensor, audioSensors]);
  const audioReading = selectedRoi && isObservationRoi(selectedRoi)
    ? observationReadings(roiToObservationPoint(selectedRoi), sensors, readings, telemetry.now).find((row) => row.metric === "ultrasound.db") : null;
  const pointKey = JSON.stringify([selection, equipmentId, audioSensorIds]);
  useEffect(() => {
    if (source !== "DEVICE_ANGLE") { setAudioReadiness(null); return undefined; }
    if (!deviceAudioSensors.some((sensor) => sensor.id === deviceSensorId)) {
      setDeviceSensorId(deviceAudioSensors[0]?.id ?? "");
      setAudioReadiness(null);
      return undefined;
    }
    const serverSensorId = deviceAudioSensors.find((sensor) => sensor.id === deviceSensorId)?.serverSensorId;
    if (!serverSensorId) { setAudioReadiness(null); return undefined; }
    const controller = new AbortController();
    setAudioReadiness({ loading: true });
    loadAudioReadiness(projectId, equipmentId, serverSensorId, controller.signal)
      .then((result) => { if (!controller.signal.aborted) setAudioReadiness({ result }); })
      .catch((issue) => { if (!controller.signal.aborted) setAudioReadiness({ error: issue.message }); });
    return () => controller.abort();
  }, [source, deviceSensorId, deviceAudioSensors, projectId, equipmentId]);
  useEffect(() => {
    if (section !== "AUDIO" || !selection || !listening || telemetry.simulated) return;
    const controller = new AbortController();
    let active = true, timer, lastRevision = "", retryDelay = 3000;
    const poll = async () => {
      const player = audioRef.current;
      if (player && !player.paused && !player.ended) {
        timer = setTimeout(poll, 3000);
        return;
      }
      try {
        const audioSelection = source === "DEVICE_ANGLE" ? selection : { ...selection, model };
        const result = await requestPointAudio(projectId, equipmentId, audioSelection, audioSensorIds, controller.signal);
        if (!active) return;
        const revision = JSON.stringify([result.url, result.measuredAt ?? null]);
        if (revision !== lastRevision) {
          lastRevision = revision;
          const next = { ...result, key: pointKey, sequence: ++requestSequence.current };
          if (!audioRef.current || audioRef.current.ended || audioRef.current.paused) setAudio(next);
          else queuedAudio.current = next;
        }
        retryDelay = 3000;
        setError("");
      } catch (issue) {
        if (active && !controller.signal.aborted) {
          setError(issue.message);
          retryDelay = issue.retryable === false ? 0 : Math.min(30000, retryDelay * 2);
          if (!retryDelay) setAudio(null);
        }
      } finally { if (active && retryDelay) timer = setTimeout(poll, retryDelay); }
    };
    queueMicrotask(() => {
      if (!active) return;
      if (!audioSensorIds.length) {
        setAudio(null);
        setError("선택 공간에 청취 가능한 실물 초음파 센서가 없습니다.");
        return;
      }
      setError("");
      void poll();
    });
    return () => { active = false; clearTimeout(timer); controller.abort(); queuedAudio.current = null; };
  }, [section, source, selection, listening, projectId, equipmentId, model, pointKey, audioSensorIds, telemetry.simulated, retry]);
  useEffect(() => {
    if (section !== "AUDIO" || source === "DEVICE_ANGLE" || !selection || !listening || !telemetry.simulated) return undefined;
    const url = URL.createObjectURL(demoAudioBlob());
    queueMicrotask(() => setAudio({ url, key: pointKey, sequence: ++requestSequence.current }));
    return () => URL.revokeObjectURL(url);
  }, [section, source, pointKey, selection, listening, telemetry.simulated]);
  const currentAudio = listening && (!telemetry.simulated || (source === "SURFACE" || audioReading?.value != null)) && audio?.key === pointKey ? audio : null;
  useEffect(() => { if (audioRef.current) { audioRef.current.volume = volume; audioRef.current.muted = muted; } }, [volume, muted, currentAudio]);
  async function confirmAlarm(alarm) {
    setConfirmingId(alarm.id);
    setError("");
    try {
      await telemetry.acknowledge(alarm);
      // Don't reopen a camera if the operator left the alarm panel while waiting.
      if (alarmListRef.current && alarm.roiId && (!alarm.equipmentId || alarm.equipmentId === equipmentId)) {
        onAlarmConfirmed?.(alarm.roiId);
      }
    } catch (issue) {
      setError(issue.message);
    } finally {
      setConfirmingId(null);
    }
  }
  const title = { AUDIO: "소리 듣기", THERMAL: "열화상", ALARMS: "경고 이벤트" }[section];
  return <>
    <header className={styles.panelHeader}><strong>{title}</strong><ViewerPanelCloseButton panel={title} onClose={onClose} /></header>
    {section === "ALARMS" && <p className={styles.connectionStatus} role="status">{STATUS[telemetry.status]}</p>}
    {section === "THERMAL" && <>
      {thermalReadouts.map((item) => <section key={item.id} className={styles.thermalReadout} aria-label={`${item.name} 온도 분포`}>
        <div className={styles.thermalReadoutHeading}><strong>{item.name}</strong><label className={styles.thermalCameraToggle}><input type="checkbox" checked={Boolean(item.projectionEnabled) && !hiddenThermalCameraIds.includes(item.id)} disabled={!item.projectionEnabled} onChange={(event) => onThermalCameraVisibilityChange?.(item.id, event.target.checked)} aria-label={`${item.name} 월드 열화상 표시`} />{item.projectionEnabled ? "월드 표시" : "투영 미설정"}</label></div>
        {item.imageUrl ? <ViewerThermalPreview url={item.imageUrl} thermalError={item.thermalError} /> : <ThermalMetrics summary={item.summary} />}
        {item.grid && item.summary && <ViewerThermalPreview grid={item.grid} summary={item.summary} />}
        <button type="button" className={styles.thermalDetailButton} onClick={() => setDetailCameraId(item.id)}>상세 보기</button>
      </section>)}
      {!thermalReadouts.length && <p className={styles.hint}>{telemetry.legend ? `온도 범위 ${telemetry.legend.min} ~ ${telemetry.legend.max} ℃` : "열화상 데이터 수신 대기"}</p>}
      {!availability.THERMAL && thermalReadouts.length > 0 && <p role="status" className={styles.hint}>최신 열화상 수신 대기</p>}
      <dialog ref={detailRef} className={styles.thermalDetailDialog} onClose={() => setDetailCameraId(null)} aria-label={detailCamera ? `${detailCamera.name} 열화상 상세` : "열화상 상세"}>
        {detailCamera && <><header className={styles.thermalDetailHeader}><div><small>열화상 카메라</small><h2>{detailCamera.name}</h2></div><ViewerPanelCloseButton panel="열화상 상세" onClose={() => detailRef.current?.close()} /></header>
          <div className={styles.thermalDetailBody}>{detailCamera.imageUrl ? <ViewerThermalPreview url={detailCamera.imageUrl} thermalError={detailCamera.thermalError} /> : <ThermalMetrics summary={detailCamera.summary} />}
            {detailCamera.grid && detailCamera.summary && <ViewerThermalPreview grid={detailCamera.grid} summary={detailCamera.summary} />}
            {!detailCamera.imageUrl && <section><h3>온도 변화</h3><ThermalHistoryChart history={thermalHistory[detailCamera.id]} /></section>}
            <dl className={styles.thermalCameraInfo}><div><dt>식별 번호</dt><dd>{detailCamera.identifier}</dd></div><div><dt>통신 상태</dt><dd>{detailCamera.connectionStatus}</dd></div><div><dt>마지막 갱신</dt><dd>{measuredTime(detailCamera.measuredAt)}</dd></div></dl>
          </div></>}
      </dialog>
    </>}
    {(layerError || (section === "ALARMS" && telemetry.error)) && <p className={styles.error} role="alert">{layerError || telemetry.error}</p>}
    {section === "AUDIO" && <>
    <p className={styles.hint}>{source === "DEVICE_ANGLE" ? "선택한 초음파 센서의 설치 기준 0° 음원입니다. 3D 지점에서 발생한 음원이라는 뜻은 아닙니다."
      : telemetry.simulated ? "선택한 위치의 가상 음원을 재생합니다."
      : enclosureSpaces.length ? "선택 공간의 초음파 센서 데이터를 합성한 음원을 재생합니다." : "설비에 연결된 초음파 센서 데이터를 합성한 음원을 재생합니다."}</p>
    <label className={styles.audioSourceLabel}>청취 대상<select aria-label="청취 대상" value={source} onChange={(event) => { const next = event.target.value; setSource(next); setPicking(next === "SURFACE" && Boolean(equipmentId) && !sensorView); onRoiSelect(next === "ROI" ? roiId : ""); setError(""); }}><option value="SURFACE">3D 표면 위치</option><option value="ROI">관심 영역</option><option value="DEVICE_ANGLE">센서 0° 방향</option></select></label>
    <div className={styles.audioSourceDetail}>
    {source === "SURFACE" ? <>
      <button type="button" disabled={!equipmentId || sensorView} aria-pressed={picking} onClick={() => setPicking(!picking)}>{picking ? "위치 선택 일시 중지" : "3D 표면 선택 재개"}</button>
      {sensorView && <p className={styles.hint}>자유 시점에서 위치를 선택하세요.</p>}
      {point && <small className={styles.hint}>선택 위치 · {referencePoint.position.map((value) => value.toFixed(2)).join(", ")} m</small>}
    </> : source === "DEVICE_ANGLE" ? <>
      <label>초음파 센서<select aria-label="0° 음원을 들을 초음파 센서" value={selectedDeviceSensor?.id ?? ""} onChange={(event) => { setDeviceSensorId(event.target.value); setError(""); }}>
        {!deviceAudioSensors.length && <option value="">연결된 실물 센서 없음</option>}
        {deviceAudioSensors.map((sensor) => <option key={sensor.id} value={sensor.id}>{sensor.name} · 서버 ID {sensor.serverSensorId}</option>)}
      </select></label>
      {selectedDeviceSensor && <small className={styles.hint}>{audioReadiness?.loading ? "센서 준비 상태 확인 중"
        : audioReadiness?.error ? `준비 상태 확인 실패 · ${audioReadiness.error}`
          : audioReadiness?.result?.ready === true || audioReadiness?.result?.available === true || ["READY", "AVAILABLE"].includes(audioReadiness?.result?.status)
            ? "센서 준비 완료" : audioReadiness?.result?.ready === false || audioReadiness?.result?.available === false || ["NOT_READY", "UNAVAILABLE", "DISCONNECTED"].includes(audioReadiness?.result?.status)
              ? "센서 음원 준비 대기" : audioReadiness?.result ? "센서 준비 상태 수신" : "센서 준비 상태 확인 전"}</small>}
      {telemetry.simulated && <p className={styles.hint}>센서 0° 청취는 실시간 서버 연결에서 사용할 수 있습니다.</p>}
    </> : <>
      <label>소리를 들을 관심 영역<select aria-label="소리를 들을 관심 영역" value={selectedRoi?.id ?? ""} onChange={(event) => { setRoiId(event.target.value); onSimulationTargetChange?.(event.target.value); onRoiSelect(event.target.value); }}><option value="">관심 영역 선택</option>{audioRois.map((roi) => <option key={roi.id} value={roi.id}>{roi.name}</option>)}</select></label>
      {!audioRois.length && <p className={styles.hint}>저장된 일반 관심 영역이 없습니다.</p>}
    </>}
    </div>
    {source === "DEVICE_ANGLE" && selectedDeviceSensor && <section className={styles.audioSensorList} aria-label="선택한 초음파 센서">
      <div className={styles.audioSensorListHeading}><strong>선택 센서</strong><span>1개</span></div>
      <ul><li><strong>{selectedDeviceSensor.name}</strong><small>{selectedDeviceSensor.position.map((value, index) => `${["X", "Y", "Z"][index]} ${value.toFixed(2)}`).join(" · ")} m</small></li></ul>
    </section>}
    {audioTargetPosition && !telemetry.simulated && <section className={styles.audioSensorList} aria-label="청취 공간 초음파 센서">
      <div className={styles.audioSensorListHeading}><strong>청취 공간 센서</strong><span>{audioSensors.length}개</span></div>
      {audioSensors.length ? <ul>{audioSensors.map((sensor) => <li key={sensor.id}>
        <strong>{sensor.name}{sensor.synthetic && " · 시험용 (청취 제외)"}</strong>
        <small>{sensor.position.map((value, index) => `${["X", "Y", "Z"][index]} ${value.toFixed(2)}`).join(" · ")} m</small>
      </li>)}</ul> : <p className={styles.hint}>선택 공간에 배치된 초음파 센서가 없습니다.</p>}
    </section>}
    {source === "ROI" && Number.isFinite(audioReading?.value) && <div className={styles.audioSignal} role="status"><span>선택 영역의 초음파</span><strong>{audioReading.value.toFixed(1)} <small>{audioReading.unit}</small></strong><small>{audioReading.state?.label ?? "수신 중"}</small></div>}
    {source === "ROI" && audioReading?.spectrum && <UltrasonicSpectrum reading={audioReading} />}
    <div className={styles.audioPlayback}>
      {listening && error && !currentAudio && !telemetry.simulated
        ? <button type="button" disabled={!selection || !audioSensorIds.length || telemetry.simulated} onClick={() => setRetry((value) => value + 1)}>다시 요청</button>
        : <button type="button" disabled={!selection || (source === "DEVICE_ANGLE" && telemetry.simulated)} aria-pressed={listening} onClick={() => { if (listening) { setAudio(null); queuedAudio.current = null; setError(""); } setListening(!listening); }}>{listening ? "듣기 일시정지" : "듣기 재개"}</button>}
    </div>
    {selection && listening && !currentAudio && !error && <p className={styles.hint} role="status">새 음원을 기다리는 중입니다.</p>}
    {currentAudio && <AudioPlayer key={`${pointKey}:${currentAudio.sequence}`} audioRef={audioRef} autoPlay loop={telemetry.simulated} src={currentAudio.url} ariaLabel="선택 위치 음원" volume={volume} muted={muted} onVolumeChange={setVolume} onMutedChange={setMuted} onEnded={() => { setAudio(queuedAudio.current); queuedAudio.current = null; }} onCanPlay={(event) => { void event.currentTarget.play().catch((issue) => { if (issue.name === "NotAllowedError") setError("브라우저가 자동 재생을 차단했습니다. 재생 버튼을 눌러주세요."); }); }} onError={() => setError("음원을 재생할 수 없습니다. 서버의 오디오 형식을 확인하세요.")} />}
    {!telemetry.simulated && <SensorSpectra equipmentId={equipmentId} sensorIds={audioTargetPosition || source === "DEVICE_ANGLE" ? audioSensorIds : null} />}
    </>}
    {error && <p role="alert" className={styles.error}>{error}</p>}
    {section === "ALARMS" && <>
    <strong role="status">미확인 경고 {telemetry.alarms.filter((alarm) => !alarm.acknowledgedAt).length}건</strong>
    {!telemetry.alarms.length && <p className={styles.hint}>수신한 경고 이벤트가 없습니다.</p>}
    <div className={styles.list} ref={alarmListRef}>{telemetry.alarms.map((alarm) => (
      <article key={alarm.id} data-status={alarm.severity}>
        <div className={styles.alarmHeading}>
          <span className={styles.alarmOrigin}>{alarm.simulated || ["SIMULATION", "DEMO"].includes(alarm.dataSource)
            ? "시뮬레이션" : alarm.dataSource === "ROI_JUDGEMENT" ? "뷰어" : "서버"}</span>
          <strong>{alarm.severity === "DANGER" ? "이상" : "요주의"}</strong>
          {Number.isFinite(Date.parse(alarm.occurredAt)) && <time dateTime={alarm.occurredAt}>{new Date(alarm.occurredAt).toLocaleTimeString("ko-KR")}</time>}
        </div>
        <strong className={styles.alarmName}>{alarm.name ?? alarm.roiId ?? "설비"}</strong>
        {(alarm.detail || alarm.message) && <p className={styles.alarmMessage}>{alarm.detail || alarm.message}</p>}
        {alarm.dataSource === "ROI_JUDGEMENT" ? <button type="button" onClick={() => onAlarmConfirmed?.(alarm.roiId)}>관심 영역 열기</button>
          : alarm.dataSource === "ENCLOSURE" && alarm.serverId == null && !alarm.acknowledgedAt
          ? <p className={styles.hint}>경고 식별 정보가 없어 확인할 수 없습니다.</p>
          : <button type="button" disabled={Boolean(alarm.acknowledgedAt) || confirmingId !== null} onClick={() => confirmAlarm(alarm)}>
          {alarm.acknowledgedAt ? "확인됨" : confirmingId === alarm.id ? "확인 중…" : "경고 확인"}
        </button>}
      </article>
    ))}</div>
    </>}
    {section === "THERMAL" && <label className={styles.thermalOpacity}>열화상 불투명도 · {Math.round(opacity * 100)}%<input aria-label="열화상 불투명도" type="range" min="0" max="1" step="0.05" value={opacity} onChange={(event) => setOpacity(Number(event.target.value))} /></label>}
  </>;
}
