import { useContext, useEffect, useRef, useState } from "react";
import { getEnclosureSurfaces } from "../model/equipmentEnclosure";
import { normalizeSensorProjection, sensorProjectionFrame } from "../model/sensorProjection";
import { activeVisionSample } from "../model/sensorImageTransform";
import { getSensorCapabilities } from "../model/equipmentDetailModel";
import { calibrationPayload, imageProcessingPayload, downloadMonitoringJson, mediaUrl } from "../model/monitoringContract";
import { IMAGE_PLANES, resolveImageSurface } from "../model/textureSurfaceMapping";
import { readProjects } from "@/features/portal/projects/projectRepository";
import ImageTransformEditor from "./ImageTransformEditor";
import useSensorProjectionFrames from "../store/useSensorProjectionFrames";
import { EditorVisionFrames } from "../store/editorVisionFrames";
import useThermalImage from "../store/useThermalImage";
import { activeThermalSample, loadThermalSample, temperatureSummary, THERMAL_SAMPLE_URL, THERMAL_PALETTES } from "../model/thermalFrame";
import ThermalFramePreview from "./ThermalFramePreview";
import ThermalCameraPlacement from "./ThermalCameraPlacement";
import VisionSamplePicker from "./VisionSamplePicker";
import VisionSurfaceRegionFields from "./VisionSurfaceRegionFields";
import { isImageOnlyBinding, usesVisionCamera, visionProjectionSettings } from "../model/visionSurfaceBinding.js";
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
  const serverVision = vision && p.kind === "VISION" && sensor.serverSensorId && sensor.dataSource !== "DEMO";
  const editorFrames = useContext(EditorVisionFrames);
  const samples = useSensorProjectionFrames([{ ...sensor, textureProjection: { ...p, enabled: true } }], false, { live: false });
  const frames = p.kind === "VISION" ? editorFrames : samples;
  const response = frames.find((item) => item.bindingId === sensor.id);
  const frame = sensorProjectionFrame({ ...sensor, textureProjection: p }, frames);
  const editingSensor = frame ? { ...sensor, frameUrl: frame.url, frameMeasuredAt: frame.measuredAt, resolution: frame.resolution ?? sensor.resolution, textureProjection: p } : { ...sensor, textureProjection: p };
  const thermalImage = useThermalImage(p.kind === "THERMAL" ? frame?.temperatureGrid : null, p);
  useEffect(() => { sensorRef.current = sensor; }, [sensor]);
  useEffect(() => () => requestRef.current?.abort(), []);
  const sample = p.kind === "VISION" ? activeVisionSample(sensor) : null;
  const thermalSample = p.kind === "THERMAL" ? activeThermalSample(sensor) : null;
  const source = p.kind === "THERMAL" ? thermalImage.source || mediaUrl(frame?.url, sensor.dataSource === "DEMO") : mediaUrl(sample?.url ?? editingSensor.frameUrl, sensor.dataSource === "DEMO");
  const surfaces = getEnclosureSurfaces(equipment).filter((surface) => !surface.id.endsWith("-doors-outside") || (p.kind === "VISION" && p.target === "PROXY"));
  const imageSurface = resolveImageSurface(equipment, p);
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
  const exportPayload = p.kind === "VISION" && !camera
      ? imageProcessingPayload(readProjects().activeId, equipment, editingSensor, assets)
      : calibrationPayload(readProjects().activeId, equipment, editingSensor, assets);
  function exportImage() {
    downloadMonitoringJson("sensor-image-transform.json", exportPayload);
  }
  return <div className={styles.content}>
    <fieldset className={styles.settingsGroup}><legend>배치 확인용 참고 이미지</legend>
      {p.kind === "VISION" && <label className={styles.field}><span>참고 이미지 URL</span><input type="url" placeholder="https://…/reference.jpg" value={sensor.frameUrl ?? ""} onChange={(event) => onChange(sensor.id, { frameUrl: event.target.value })} /></label>}
      {serverVision && (sample || !p.enabled ? <button type="button" onClick={applyServerVision}>서버 영상 적용</button>
        : <p className={styles.help}>{frame ? "서버 영상 적용 중" : "서버 영상 수신 대기"}</p>)}
      {!serverVision && !sample && !thermalSample && <p className={styles.help}>참고 이미지나 샘플로 배치를 맞추세요.</p>}
    {vision && p.kind === "VISION" && <VisionSamplePicker key={sensor.id} sample={sample} onApply={applyVisionSample} onClear={() => onChange(sensor.id, { projectionSample: null })} />}
    {(thermal || p.kind === "THERMAL") && <div className={styles.sampleSource}>
      <div className={styles.actionRow}><button type="button" disabled={busy} onClick={loadTemperatureSample}>{busy ? "샘플 불러오는 중…" : thermalSample ? "열화상 CSV 다시 불러오기" : "열화상 CSV 샘플 불러오기"}</button>
        {thermalSample && <button type="button" onClick={() => { onChange(sensor.id, { thermalSample: null }); setMessage("열화상 샘플을 해제했습니다."); }}>샘플 해제</button>}</div>
      <p className={styles.help}>{thermalSample ? `샘플 테스트 중 · ${thermalSample.width} × ${thermalSample.height}px · 실시간 수신 아님` : "thermal_sample.csv를 온도 이미지로 변환합니다. 서버 연결 없이 배치·투영을 시험할 수 있습니다."}</p>
    </div>}
    {message && <p className={styles.help} role="status">{message}</p>}
    {response?.error && <p className={styles.help} role="alert">{response.error}</p>}
    </fieldset>
    {p.kind === "THERMAL" && <>
      <fieldset className={styles.settingsGroup}><legend>열화상 원본·색상</legend>
        <ThermalFramePreview grid={frame?.temperatureGrid} source={thermalImage.source} summary={thermalImage.summary} settings={p} />
        {!source && <p className={styles.help}>열화상 CSV 샘플로 배치와 표시 방식을 설정하세요.</p>}
        <label className={styles.field}><span>색상 팔레트</span><select value={p.palette} onChange={(event) => update({ palette: event.target.value })}>{Object.entries(THERMAL_PALETTES).map(([value, label]) => <option value={value} key={value}>{label}</option>)}</select></label>
        <p className={styles.help}>CSV의 유효한 최저·최고 온도를 프레임마다 자동으로 색상 범위에 적용합니다. 원본 온도는 바뀌지 않으며, 이미 색상이 입혀진 서버 이미지는 받은 색상을 사용합니다.</p>
      </fieldset>
      <ThermalCameraPlacement sensor={sensor} equipment={equipment} onChange={onChange} cameraController={cameraController} workspaceController={workspaceController} />
    </>}
    <fieldset className={styles.settingsGroup} data-setup-field="sensor-texture"><legend>오브젝트 텍스처</legend>
    <label className={styles.check}><input type="checkbox" checked={p.enabled} onChange={(event) => serverVision && !sensor.textureProjection && event.target.checked ? applyServerVision() : update({ enabled: event.target.checked })} />영상·온도 분포 입히기</label>
    {p.enabled && <>
      {!isImageOnlyBinding(sensor) && <label className={styles.field}><span>표시할 데이터</span><select value={p.kind} onChange={(event) => update({ kind: event.target.value })}><option value="VISION">비전 영상</option><option value="THERMAL">열화상·온도 분포</option></select></label>}
      {p.kind === "VISION" && !isImageOnlyBinding(sensor) && <label className={styles.field}><span>영상 적용 방식</span>
        <select value={camera ? "CAMERA" : "SURFACE"} onChange={(event) => update(visionProjectionSettings(sensor, equipment.id, event.target.value))}>
          <option value="SURFACE">선택한 면에 적용</option><option value="CAMERA">카메라 화각으로 투영</option>
        </select>
      </label>}
      <label className={styles.field}><span>적용할 모델</span><select value={p.target} onChange={(event) => update({ target: event.target.value, meshPath: null, meshName: "", surfaceMapping: null, surfaceId: "" })}><option value="ACTUAL">스캔</option><option value="PROXY">도형</option><option value="BOTH">스캔 + 도형</option></select></label>
      {camera ? <p className={styles.help}>카메라의 위치와 방향, 화각, 관측 거리 안에서 가장 먼저 보이는 표면에 영상을 입힙니다.</p> : <>
      {p.target !== "ACTUAL" && <label className={styles.field}><span>도형 적용면</span><select value={p.surfaceId} onChange={(event) => update({ surfaceId: event.target.value, surfaceMapping: null })}><option value="">{p.kind === "VISION" ? "오브젝트 기준 방향 사용" : "카메라에 보이는 면"}</option>{p.surfaceId && !surfaces.some((s) => s.id === p.surfaceId) && <option value={p.surfaceId}>적용면을 다시 선택하세요</option>}{surfaces.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}</select></label>}
      {p.kind === "VISION" && !p.surfaceId && <label className={styles.field}><span>이미지를 붙일 방향</span><select value={p.surfaceMapping ? "PICKED" : p.imagePlane} onChange={(event) => update({ imagePlane: event.target.value, surfaceMapping: null })}>
        {p.surfaceMapping && <option value="PICKED">3D에서 선택한 표면</option>}{Object.entries(IMAGE_PLANES).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select></label>}
      {p.meshPath !== null && <p className={styles.help}>선택한 스캔 부분: {p.meshName || "이름 없음"} <button type="button" onClick={() => update({ meshPath: null, meshName: "", surfaceMapping: null })}>전체로 변경</button></p>}
      <p className={styles.help}>{p.kind === "VISION" ? "3D 화면의 ‘영상 적용면 선택’으로 붙일 면을 고르세요. 센서 설치 위치·방향·화각을 바꿔도 이미지 배치는 유지됩니다." : "3D 화면의 ‘영상 적용면 선택’으로 부분을 고르세요. 열화상은 센서의 방향·화각·관측 거리에 맞춰 표시됩니다."}</p>
      </>}
      <label className={styles.field}><span>영상 불투명도 · {Math.round(p.opacity * 100)}%</span><input type="range" min="0" max="1" step=".01" value={p.opacity} onChange={(event) => update({ opacity: Number(event.target.value) })} /></label>
      {p.kind === "VISION" && !camera && <VisionSurfaceRegionFields key={`${sensor.id}:${p.surfaceId}:${p.meshPath}:${p.imagePlane}`} region={p.targetRegion} surface={resolveImageSurface(equipment, { ...p, targetRegion: null })} layerOrder={p.layerOrder} onChange={update} />}
      <ImageTransformEditor sensor={editingSensor} source={source} surface={p.kind === "VISION" && !camera ? imageSurface : { width: sensor.aspectRatio || 1, height: 1 }} onChange={update} onExport={exportImage} />
      <details className={styles.transformDetails}><summary>현재 변환 수치·내보내기</summary>
        <p className={styles.help}>가로 {(p.scaleX * p.zoom * 100).toFixed(1)}% · 세로 {(p.scaleY * p.zoom * 100).toFixed(1)}% · 회전 {p.rotation}° · 기준점 ({p.pivotX}, {p.pivotY})</p>
        <pre className={styles.transformJson}>{JSON.stringify(exportPayload, null, 2)}</pre>
        <button type="button" onClick={exportImage}>이미지 가공 JSON 내보내기</button>
        <p className={styles.help}>{camera ? "카메라 위치·방향·화각과 영상 보정값을 함께 내보냅니다." : "원본 크기·편집 수치·변환 행렬·적용면 기준을 내보냅니다."}</p>
      </details>
    </>}
  </fieldset></div>;
}
