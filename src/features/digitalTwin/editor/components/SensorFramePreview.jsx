import { connectionFor } from "../model/sensorConnections.js";
import { sensorHasImaging, getSensorCapabilities } from "../model/equipmentDetailModel";
import { useContext, useState } from "react";
import { snapshotUrl } from "../model/editorVisionSnapshots.js";
import VisionRefreshButton from "./VisionRefreshButton";
import { mediaUrl } from "../model/monitoringContract";
import { activeVisionSample, normalizeSensorProjection } from "../model/sensorImageTransform";
import { sensorProjectionFrame } from "../model/sensorProjection";
import { activeThermalSample } from "../model/thermalFrame";
import { EditorVisionFrames } from "../store/editorVisionFrames";
import useThermalImage from "../store/useThermalImage";
import styles from "./EquipmentDetailWorkspace.module.css";
import { isImageOnlyBinding } from "../model/visionSurfaceBinding.js";
import SensorResponseDetails from "./SensorResponseDetails";

function VisionImage({ frame, name }) {
  const [status, setStatus] = useState("이미지 불러오는 중…");
  return <>
    <img src={frame[snapshotUrl]} alt={`${name} 서버 영상`} onLoad={({ currentTarget }) => {
      setStatus(`이미지 표시 완료 · ${currentTarget.naturalWidth} × ${currentTarget.naturalHeight}`);
    }} onError={() => setStatus("프레임 정보는 받았지만 이미지를 표시할 수 없습니다.")} />
    <small role="status">{status}</small>
    <small>촬영 {new Date(frame.measuredAt).toLocaleString("ko-KR", { hour12: false })}</small>
  </>;
}

export default function SensorFramePreview({ sensor, sensorView, onSensorViewChange }) {
  const [error, setError] = useState("");
  const [previewServer, setPreviewServer] = useState(false);
  const imaging = sensorHasImaging(sensor);

  const capabilities = getSensorCapabilities(sensor);
  const projection = normalizeSensorProjection({ kind: capabilities.includes("THERMAL") && !capabilities.includes("VISION") ? "THERMAL" : "VISION", ...sensor.textureProjection });
  const connection = connectionFor(sensor, projection.kind);
  const demo = connection.dataSource === "DEMO";
  const sample = projection.kind === "THERMAL" ? activeThermalSample(sensor) : activeVisionSample(sensor);
  const serverVision = !demo && connection.serverSensorId && capabilities.includes("VISION") && projection.kind === "VISION";
  const showServer = serverVision && (!sample || (previewServer && !isImageOnlyBinding(sensor) && !sample.textureAssetId));
  const { frames, refresh } = useContext(EditorVisionFrames);
  const current = frames.find((frame) => frame.bindingId === sensor.id && frame.kind === projection.kind);
  const serverThermal = projection.kind === "THERMAL" && !sample && !demo && Boolean(connection.serverSensorId);
  const latest = projection.kind === "THERMAL"
    ? sensorProjectionFrame({ ...sensor, textureProjection: projection }, frames) ?? {}
    : sample ?? { url: sensor.frameUrl };
  const thermal = useThermalImage(latest.temperatureGrid, projection);
  const source = sample?.textureAssetId ? current?.url : thermal.source || latest[snapshotUrl] || mediaUrl(latest.url, demo);
  return <aside className={styles.framePreview} data-camera-safe-ui aria-label="센서 방향·관측 이미지 확인">
    <header><strong>{sensor.name} · {showServer || serverThermal ? "서버 영상" : imaging ? sample?.textureAssetId ? "업로드 이미지" : sample ? "샘플 테스트" : "참고 이미지" : "정면 방향 확인"}</strong></header>
    {showServer ? <>
      {current?.[snapshotUrl] && <VisionImage key={current[snapshotUrl]} frame={current} name={sensor.name} />}
      <VisionRefreshButton frame={current} onRefresh={() => refresh(connection.serverSensorId)} />
      <SensorResponseDetails title="영상 프레임 응답" response={current?.response} />
    </> : <>
    {imaging && (source ? <img src={source} alt={`${sensor.name} 배치 확인용 참고 이미지`} onLoad={() => setError("")} onError={() => setError("참고 이미지를 불러오지 못했습니다.")} /> : !(serverThermal && current?.error) && <p>{sample || serverThermal ? current?.error || "이미지를 불러오는 중입니다." : "이미지·텍스처에서 참고 이미지나 샘플을 선택하세요."}</p>)}
    {thermal.summary && <small>최저 {thermal.summary.min.toFixed(2)} / 평균 {thermal.summary.average.toFixed(2)} / 최고 {thermal.summary.max.toFixed(2)}°C</small>}
    {serverThermal && <>
      {latest.measuredAt && <small>촬영 {new Date(latest.measuredAt).toLocaleString("ko-KR", { hour12: false })}</small>}
      <VisionRefreshButton frame={current} onRefresh={() => refresh(connection.serverSensorId, "THERMAL")} />
    </>}
    {sample && <small>{sample.textureAssetId ? "업로드 이미지" : "샘플 이미지"} · 실시간 수신 아님</small>}
    {error && <p role="alert">{error}</p>}
    </>}
    {serverVision && sample && !sample.textureAssetId && !isImageOnlyBinding(sensor) && <button type="button" onClick={() => {
      if (!showServer && !current) void refresh(connection.serverSensorId);
      setPreviewServer(!showServer);
    }}>{showServer ? "샘플 이미지 보기" : "서버 영상 보기"}</button>}
    {!isImageOnlyBinding(sensor) && <><button type="button" aria-pressed={sensorView} onClick={() => onSensorViewChange?.(!sensorView)}>{sensorView ? "자유 시점으로 돌아가기" : "센서 정면 시점 확인"}</button>
    <small>{sensorView ? "센서 위치·회전·화각을 조정하면 3D 시점도 함께 움직입니다. 여백은 영상 종횡비를 맞추기 위한 영역입니다." : "청록색 화살표가 센서의 정면입니다. 센서 정면 시점에서 바라보는 설비 위치를 확인하세요."}</small></>}
    {isImageOnlyBinding(sensor) && <small>카메라 모형 없이 영상만 연결됩니다. 이미지·텍스처에서 적용면과 범위를 지정하세요.</small>}
  </aside>;
}
