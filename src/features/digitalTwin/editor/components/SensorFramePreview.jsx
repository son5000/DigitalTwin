import { connectionFor } from "../model/sensorConnections.js";
import { sensorHasImaging, getSensorCapabilities } from "../model/equipmentDetailModel";
import { useContext, useEffect, useState } from "react";
import { getSensorFrame } from "../api/monitoringClient";
import { mediaUrl } from "../model/monitoringContract";
import { activeVisionSample, normalizeSensorProjection } from "../model/sensorImageTransform";
import { activeThermalSample } from "../model/thermalFrame";
import useSensorProjectionFrames from "../store/useSensorProjectionFrames";
import { EditorVisionFrames } from "../store/editorVisionFrames";
import useThermalImage from "../store/useThermalImage";
import styles from "./EquipmentDetailWorkspace.module.css";
import { isImageOnlyBinding } from "../model/visionSurfaceBinding.js";
import SensorResponseDetails from "./SensorResponseDetails";

function VisionImage({ frame, name }) {
  const [status, setStatus] = useState("이미지 불러오는 중…");
  return <>
    <img src={frame.url} alt={`${name} 서버 영상`} onLoad={({ currentTarget }) => {
      setStatus(`이미지 표시 완료 · ${currentTarget.naturalWidth} × ${currentTarget.naturalHeight}`);
    }} onError={() => setStatus("프레임 정보는 받았지만 이미지를 표시할 수 없습니다.")} />
    <small role="status">{status}</small>
    <small>촬영 {new Date(frame.measuredAt).toLocaleString("ko-KR", { hour12: false })}</small>
  </>;
}

function VisionSnapshot({ sensorId, name, automatic, current }) {
  const [result, setResult] = useState(null);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    if (automatic) return;
    const controller = new AbortController();
    const { signal } = controller;
    async function load() {
      let response;
      try {
        const frame = await getSensorFrame(String(sensorId), signal, "VISION", (value) => { response = value; });
        if (!signal.aborted) setResult({ frame, response });
      } catch (error) {
        if (signal.aborted) return;
        const message = error.status === 404 ? "카메라에서 전송된 영상이 없습니다."
          : error.name === "TimeoutError" ? "카메라 응답 시간이 초과되었습니다."
            : error.name === "TypeError" ? "카메라 서버에 연결하지 못했습니다." : error.message;
        setResult({ error: message, response });
      }
    }
    void load();
    return () => controller.abort();
  }, [sensorId, revision, automatic]);
  const snapshot = automatic ? current : result;
  if (!snapshot) return <small role="status">카메라 영상 불러오는 중…</small>;
  const { error, response } = snapshot;
  const frame = automatic ? (current.url ? current : null) : result.frame;
  return <>
    {frame && <VisionImage key={frame.url} frame={frame} name={name} />}
    {error && <p role="alert">{error}</p>}
    <SensorResponseDetails title="영상 프레임 응답" response={response} />
    {!automatic && <button type="button" onClick={() => { setResult(null); setRevision((value) => value + 1); }}>영상 다시 조회</button>}
  </>;
}

export default function SensorFramePreview({ sensor, sensorView, onSensorViewChange }) {
  const [error, setError] = useState("");
  const [showSample, setShowSample] = useState(false);
  const imaging = sensorHasImaging(sensor);

  const capabilities = getSensorCapabilities(sensor);
  const projection = normalizeSensorProjection({ kind: capabilities.includes("THERMAL") && !capabilities.includes("VISION") ? "THERMAL" : "VISION", ...sensor.textureProjection });
  const connection = connectionFor(sensor, projection.kind);
  const demo = connection.dataSource === "DEMO";
  const sample = projection.kind === "THERMAL" ? activeThermalSample(sensor) : activeVisionSample(sensor);
  const serverVision = !demo && connection.serverSensorId && capabilities.includes("VISION") && projection.kind === "VISION";
  const showServer = serverVision && !(sample && (showSample || isImageOnlyBinding(sensor) || sample.textureAssetId));
  const current = useContext(EditorVisionFrames).find((frame) => frame.bindingId === sensor.id);
  const automatic = projection.enabled && !sample;
  const samples = useSensorProjectionFrames(projection.kind === "THERMAL" && sample ? [{ ...sensor, textureProjection: { ...projection, enabled: true } }] : [], false, { live: false });
  const latest = sample ? projection.kind === "THERMAL" ? samples[0] ?? {} : sample
    : projection.kind === "VISION" ? { url: sensor.frameUrl } : {};
  const thermal = useThermalImage(latest.temperatureGrid, projection);
  const source = sample?.textureAssetId ? current?.url : thermal.source || mediaUrl(latest.url, demo);
  return <aside className={styles.framePreview} data-camera-safe-ui aria-label="센서 방향·관측 이미지 확인">
    <header><strong>{sensor.name} · {showServer ? "서버 영상" : imaging ? sample?.textureAssetId ? "업로드 이미지" : sample ? "샘플 테스트" : "참고 이미지" : "정면 방향 확인"}</strong></header>
    {showServer ? <VisionSnapshot key={`${connection.serverSensorId}:${automatic}`} sensorId={connection.serverSensorId} name={sensor.name} automatic={automatic} current={current} /> : <>
    {imaging && (source ? <img key={source} src={source} alt={`${sensor.name} 배치 확인용 참고 이미지`} onError={() => setError("참고 이미지를 불러오지 못했습니다.")} /> : <p>{sample ? current?.error || "이미지를 불러오는 중입니다." : "이미지·텍스처에서 참고 이미지나 샘플을 선택하세요. 실제 센서 영상은 뷰어에서 확인합니다."}</p>)}
    {thermal.summary && <small>최저 {thermal.summary.min.toFixed(2)} / 최고 {thermal.summary.max.toFixed(2)}°C · 색상 범위 자동 적용</small>}
    {latest.error && <p role="alert">{latest.error}</p>}
    {sample && <small>{sample.textureAssetId ? "업로드 이미지" : "샘플 이미지"} · 실시간 수신 아님</small>}
    {error && <p role="alert">{error}</p>}
    </>}
    {serverVision && sample && !sample.textureAssetId && !isImageOnlyBinding(sensor) && <button type="button" onClick={() => setShowSample(!showSample)}>{showServer ? "샘플 이미지 보기" : "서버 영상 보기"}</button>}
    {!isImageOnlyBinding(sensor) && <><button type="button" aria-pressed={sensorView} onClick={() => onSensorViewChange?.(!sensorView)}>{sensorView ? "자유 시점으로 돌아가기" : "센서 정면 시점 확인"}</button>
    <small>{sensorView ? "센서 위치·회전·화각을 조정하면 3D 시점도 함께 움직입니다. 여백은 영상 종횡비를 맞추기 위한 영역입니다." : "청록색 화살표가 센서의 정면입니다. 센서 정면 시점에서 바라보는 설비 위치를 확인하세요."}</small></>}
    {isImageOnlyBinding(sensor) && <small>카메라 모형 없이 영상만 연결됩니다. 이미지·텍스처에서 적용면과 범위를 지정하세요.</small>}
  </aside>;
}
