import { connectionFor } from "../model/sensorConnections.js";
import { useContext, useEffect, useRef, useState } from "react";
import { normalizeSensorProjection, sensorProjectionFrame } from "../model/sensorProjection";
import { activeVisionSample } from "../model/sensorImageTransform";
import { getSensorCapabilities } from "../model/equipmentDetailModel";
import { calibrationPayload, imageProcessingPayload, downloadMonitoringJson, mediaUrl } from "../model/monitoringContract";
import { readProjects } from "@/features/portal/projects/projectRepository";
import ImageTransformEditor from "./ImageTransformEditor";
import { snapshotUrl } from "../model/editorVisionSnapshots.js";
import { EditorVisionFrames } from "../store/editorVisionFrames";
import useThermalImage from "../store/useThermalImage";
import { activeThermalSample, loadThermalSample, temperatureSummary, THERMAL_SAMPLE_URL, THERMAL_PALETTES } from "../model/thermalFrame";
import ThermalFramePreview from "./ThermalFramePreview";
import ViewerThermalPreview from "./ViewerThermalPreview";
import ThermalCameraPlacement from "./ThermalCameraPlacement";
import VisionSamplePicker from "./VisionSamplePicker";
import { usesVisionCamera, visionProjectionSettings } from "../model/visionSurfaceBinding.js";
import styles from "./MonitoringSettingsPanel.module.css";

export default function SensorProjectionFields({ sensor, equipment, assets = [], onChange, cameraController, workspaceController }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const requestRef = useRef(null);
  const sensorRef = useRef(sensor);
  const vision = getSensorCapabilities(sensor).includes("VISION");
  const thermal = getSensorCapabilities(sensor).includes("THERMAL");
  const p = normalizeSensorProjection({ kind: thermal && !vision ? "THERMAL" : "VISION", ...sensor.textureProjection });
  const camera = usesVisionCamera(sensor);
  const connection = connectionFor(sensor, p.kind);
  const serverVision = vision && p.kind === "VISION" && Boolean(connection.serverSensorId) && connection.dataSource !== "DEMO";
  const { frames, refresh } = useContext(EditorVisionFrames);
  const serverThermal = p.kind === "THERMAL" && Boolean(connection.serverSensorId) && connection.dataSource !== "DEMO";
  const response = frames.find((item) => item.bindingId === sensor.id && item.kind === p.kind);
  const frame = sensorProjectionFrame({ ...sensor, textureProjection: p }, frames);
  const editingSensor = frame ? { ...sensor, frameUrl: frame.url, frameMeasuredAt: frame.measuredAt, resolution: frame.resolution ?? sensor.resolution, textureProjection: p } : { ...sensor, textureProjection: p };
  const thermalImage = useThermalImage(p.kind === "THERMAL" ? frame?.temperatureGrid : null, p);
  useEffect(() => { sensorRef.current = sensor; }, [sensor]);
  useEffect(() => () => requestRef.current?.abort(), []);
  const sample = p.kind === "VISION" ? activeVisionSample(sensor) : null;
  const thermalSample = p.kind === "THERMAL" ? activeThermalSample(sensor) : null;
  const source = frame?.[snapshotUrl] ?? (sample?.textureAssetId ? frame?.url : p.kind === "THERMAL" ? thermalImage.source || mediaUrl(frame?.url, connection.dataSource === "DEMO") : mediaUrl(sample?.url ?? editingSensor.frameUrl, connection.dataSource === "DEMO"));
  const update = (changes) => onChange(sensor.id, { textureProjection: normalizeSensorProjection({ ...p, equipmentId: equipment.id, ...changes }) });
  function applyServerVision() {
    const mode = camera || !sensor.textureProjection ? "CAMERA" : "SURFACE";
    onChange(sensor.id, {
      projectionSample: null,
      textureProjection: normalizeSensorProjection(visionProjectionSettings(sensor, equipment.id, mode, sensor.textureProjection?.target)),
    });
    setMessage("");
  }
  function applyVisionSample(projectionSample) {
    const current = sensorRef.current;
    onChange(sensor.id, {
      projectionSample,
      textureProjection: normalizeSensorProjection({ ...current.textureProjection, enabled: true, kind: "VISION", equipmentId: equipment.id,
        target: current.textureProjection?.target ?? (assets.some((asset) => ["OBJ", "PLY", "GLTF", "GLB"].includes(asset.assetType)) ? "ACTUAL" : "PROXY") }),
    });
  }
  async function loadTemperatureSample() {
    requestRef.current?.abort();
    const request = new AbortController(); requestRef.current = request;
    setBusy(true); setMessage("");
    try {
      const grid = await loadThermalSample();
      if (request.signal.aborted) return;
      const summary = temperatureSummary(grid), current = sensorRef.current;
      onChange(sensor.id, {
        thermalSample: { enabled: true, url: THERMAL_SAMPLE_URL, width: grid.width, height: grid.height, loadedAt: new Date().toISOString() },
        textureProjection: normalizeSensorProjection({ ...current.textureProjection, enabled: true, kind: "THERMAL", equipmentId: equipment.id,
          palette: "JET",
          temperatureMin: summary.min, temperatureMax: summary.max > summary.min ? summary.max : summary.min + 1,
          target: current.textureProjection?.target ?? (assets.some((asset) => ["OBJ", "PLY", "GLTF", "GLB"].includes(asset.assetType)) ? "ACTUAL" : "PROXY") }),
      });
      setMessage("열화상 샘플을 불러왔습니다. 현재 3D 시점에 카메라를 배치한 뒤 이미지와 설비 위치를 맞추세요.");
    } catch (error) { if (!request.signal.aborted) setMessage(error.message || "온도 CSV를 읽지 못했습니다."); }
    finally { if (!request.signal.aborted) setBusy(false); }
  }
  function exportImage(draftSensor) {
    const payload = draftSensor.textureProjection.kind === "VISION" && !usesVisionCamera(draftSensor) ? imageProcessingPayload : calibrationPayload;
    downloadMonitoringJson("sensor-image-transform.json", payload(readProjects().activeId, equipment, draftSensor, assets));
  }
  return <div className={styles.content}>
    <fieldset className={styles.settingsGroup}><legend>영상 소스</legend>
      {vision && thermal && <label className={styles.field}><span>표시할 데이터</span>
        <select value={p.kind} onChange={(event) => update({ kind: event.target.value })}>
          <option value="VISION">비전 영상</option><option value="THERMAL">열화상·온도 분포</option>
        </select>
      </label>}
      {p.kind === "VISION" && sensor.placementMode !== "IMAGE_ONLY" && !sample && <label className={styles.field}><span>참고 이미지 URL</span><input type="url" placeholder="https://…/reference.jpg" value={sensor.frameUrl ?? ""} onChange={(event) => onChange(sensor.id, { frameUrl: event.target.value })} /></label>}
      {serverVision && (sample || !p.enabled ? <button type="button" onClick={applyServerVision}>서버 영상 적용</button>
        : <p className={styles.help}>{response?.loading ? "이미지 불러오는 중…" : frame ? "서버 이미지 적용 중" : "서버 이미지 없음"}</p>)}
      {p.kind === "VISION" && !serverVision && !sample && <p className={styles.help}>이미지를 업로드하거나 샘플을 선택하세요.</p>}
      {vision && p.kind === "VISION" && <VisionSamplePicker key={sensor.id} sample={sample} onApply={applyVisionSample} onClear={() => onChange(sensor.id, { projectionSample: null })} />}
    {p.kind === "THERMAL" && <div className={styles.sampleSource}>
      {serverThermal && !thermalSample && <button type="button" disabled={response?.loading}
        onClick={() => refresh(connection.serverSensorId, "THERMAL")}>{response?.loading ? "불러오는 중…" : "최신 열화상 불러오기"}</button>}
      <div className={styles.actionRow}><button type="button" disabled={busy} onClick={loadTemperatureSample}>{busy ? "샘플 불러오는 중…" : thermalSample ? "열화상 CSV 다시 불러오기" : "열화상 CSV 샘플 불러오기"}</button>
        {thermalSample && <button type="button" onClick={() => { onChange(sensor.id, { thermalSample: null }); setMessage("열화상 샘플을 해제했습니다."); }}>샘플 해제</button>}</div>
      {thermalSample && <p className={styles.help}>샘플 테스트 중 · {thermalSample.width} × {thermalSample.height}px · 실시간 수신 아님</p>}
    </div>}
    {message && <p className={styles.help} role="status">{message}</p>}
    {response?.error && <p className={styles.help} role="alert">{response.error}</p>}
    </fieldset>
    {p.kind === "THERMAL" && <>
      <fieldset className={styles.settingsGroup}><legend>열화상 원본·색상</legend>
        {frame?.url && !thermalImage.summary ? <ViewerThermalPreview url={source} thermalError={frame.thermalError} />
          : <ThermalFramePreview grid={frame?.temperatureGrid} source={thermalImage.source} summary={thermalImage.summary} settings={p} />}
        {!source && <p className={styles.help}>{serverThermal ? "열화상 영상 수신 대기" : "열화상 CSV 샘플로 배치와 표시 방식을 설정하세요."}</p>}
        <label className={styles.field}><span>색상 팔레트</span><select value={p.palette} onChange={(event) => update({ palette: event.target.value })}>{Object.entries(THERMAL_PALETTES).map(([value, label]) => <option value={value} key={value}>{label}</option>)}</select></label>
        {thermalImage.summary && <p className={styles.help}>최저·최고 온도에 맞춰 색상이 자동 조정됩니다.</p>}
        {frame?.thermalError && <p className={styles.help} role="status">{frame.thermalError.message}
          {frame.thermalError.requestId && ` (요청 ID ${frame.thermalError.requestId})`}</p>}
      </fieldset>
      <ThermalCameraPlacement sensor={sensor} equipment={equipment} onChange={onChange} cameraController={cameraController} workspaceController={workspaceController} />
    </>}
    <fieldset className={styles.settingsGroup} data-setup-field="sensor-texture"><legend>오브젝트 텍스처</legend>
    <label className={styles.check}><input type="checkbox" checked={p.enabled} onChange={(event) => serverVision && !sensor.textureProjection && event.target.checked ? applyServerVision() : update({ enabled: event.target.checked })} />영상·온도 분포 입히기</label>
    {p.enabled && <>
      <ImageTransformEditor sensor={editingSensor} equipment={equipment} cameraController={cameraController}
        serverFrame={response} onRefresh={(serverVision && !sample) || (serverThermal && !thermalSample) ? () => refresh(connection.serverSensorId, p.kind) : null}
        source={source} onApply={(textureProjection) => onChange(sensor.id, { textureProjection })} onExport={exportImage} />
    </>}
  </fieldset></div>;
}
