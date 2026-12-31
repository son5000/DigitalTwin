import { useContext, useEffect, useRef, useState } from "react";
import { EditorVisionFrames } from "../store/editorVisionFrames";
import { ultrasoundLevel } from "../model/ultrasonicLevels.js";
import { readProjects } from "@/features/portal/projects/projectRepository";
import { activeSessionProject } from "@/features/portal/projects/projectSession.js";
import { projectApiBase } from "@/features/portal/projects/projectConfigurationApi";
import { getSensorFrame, lookupSensor, monitoringApiBase, saveSensorCalibration } from "../api/monitoringClient";
import { calibrationPayload, downloadMonitoringJson, validateCalibration } from "../model/monitoringContract";
import { demoSensor } from "../model/monitoringDemo";
import styles from "./MonitoringSettingsPanel.module.css";
import { referenceFrameKey } from "../model/equipmentCoordinateFrame.js";
import { sensorLookupChanges, sensorLookupErrorMessage, sensorSerialChanges, visionTestSensorId } from "../model/sensorLookup.js";
import { canShareVisionSource, isImageOnlyBinding } from "../model/visionSurfaceBinding.js";
import { getSensorCapabilities } from "../model/equipmentDetailModel.js";
import SensorResponseDetails from "./SensorResponseDetails";

export default function SensorConnectionFields({ sensor, equipment, sensors, assets, onChange, section = "all", label = "센서" }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [testFrame, setTestFrame] = useState(null);
  const [lookup, setLookup] = useState(null);
  const [response, setResponse] = useState(null);
  const controller = useRef(null);
  useEffect(() => () => controller.current?.abort(), [sensor.id, equipment.id]);
  const connected = Boolean(sensor.serverSensorId);
  const { frames, refresh } = useContext(EditorVisionFrames);
  const capabilities = getSensorCapabilities(sensor);
  const data = frames.filter((item) => item.bindingId === sensor.id && item.sensorId === sensor.serverSensorId && capabilities.includes(item.kind) && !item.sample);
  const ultrasound = data.find((item) => item.kind === "ULTRASONIC");
  const level = ultrasoundLevel(ultrasound, "dB", [sensor]);
  const loading = data.some((item) => item.loading);
  const dataError = data.find((item) => item.error)?.error;
  const demoConnection = sensor.dataSource === "DEMO";
  const testId = visionTestSensorId(sensor);
  const testConnected = testId && demoConnection && sensor.serverSensorId === testId;
  const serverVision = connected && !demoConnection && getSensorCapabilities(sensor).includes("VISION");
  const details = lookup?.id === sensor.serverSensorId && lookup?.serialNumber === sensor.serialNumber ? lookup?.details : null;
  const projectId = readProjects().activeId;
  const payload = calibrationPayload(projectId, equipment, sensor, assets);
  const hasReference = Boolean(payload.referenceKey && (payload.referencePose || payload.ultrasonicPlacement));
  const configured = hasReference && sensor.calibration?.signature === JSON.stringify(payload);
  const frameKey = referenceFrameKey(payload.coordinateFrame);
  const confirmed = hasReference && sensor.calibrationConfirmed === true && (!payload.coordinateFrame || sensor.calibrationConfirmationFrame === frameKey) && (!(sensor.surfaceMount || sensor.scanSlotMount) || sensor.calibrationConfirmationModel === payload.model.version);
  async function connect(demo = false) {
    if (busy || loading || (connected && demoConnection && !testConnected)) return;
    const serialNumber = sensor.serialNumber?.trim();
    if (!serialNumber) { setMessage("시리얼 번호를 입력하세요."); return; }
    const testCase = serialNumber === "testcase";
    const useDemo = demo || testCase || Boolean(testId);
    if (!testCase && sensors.some((item) => item.id !== sensor.id && item.serialNumber?.trim() === serialNumber && !canShareVisionSource(sensor, item, equipment.id))) { setMessage("이미 등록된 시리얼 번호입니다. 같은 설비의 비전 영상 연결만 함께 사용할 수 있습니다."); return; }
    controller.current?.abort(); const request = new AbortController(); controller.current = request;
    setBusy(true); setMessage(""); setTestFrame(null); setResponse(null); setLookup(null);
    try {
      const frame = testId ? await getSensorFrame(testId, request.signal, "VISION", setResponse) : null;
      if (request.signal.aborted) return;
      if (testId && !frame?.url) throw new Error("테스트 영상의 이미지 주소가 없습니다.");
      const result = frame ? { id: frame.sensorId, serialNumber }
        : testCase ? { id: `demo:testcase:${sensor.id}`, serialNumber, equipmentId: equipment.id }
        : demo ? demoSensor(serialNumber, equipment.id, sensor.deviceKind ?? "VISION")
          : await lookupSensor(serialNumber, equipment.id, activeSessionProject()?.externalProjectId, request.signal, setResponse);
      if (request.signal.aborted) return;
      if (connected && String(sensor.serverSensorId) !== result.id)
        throw new Error("조회한 센서 ID가 현재 연결된 센서와 다릅니다. 기존 연결을 유지합니다.");
      if (sensors.some((item) => item.id !== sensor.id && item.serverSensorId != null && String(item.serverSensorId) === result.id && !canShareVisionSource(sensor, item, equipment.id)))
        throw new Error("이미 등록된 센서입니다. 기존 센서 연결을 확인하세요.");
      if (!connected) onChange(sensor.id, sensorLookupChanges(result, sensor, equipment.id, useDemo));
      setLookup(result);
      if (frame) setTestFrame(frame);
      if (connected && !useDemo) await Promise.all(capabilities.map((kind) => refresh?.(sensor.serverSensorId, kind)));
    } catch (error) { if (!request.signal.aborted) setMessage(sensorLookupErrorMessage(error)); }
    finally { if (!request.signal.aborted) setBusy(false); }
  }
  async function save() {
    setMessage("");
    try {
      validateCalibration(payload);
      if (!confirmed) throw new Error("위치·화각 수동 보정 확인을 먼저 선택하세요.");
      setBusy(true);
      const request = new AbortController(); controller.current = request;
      const remote = monitoringApiBase && !projectApiBase && sensor.dataSource !== "DEMO";
      let storedRemotely = false;
      let result = { revision: sensor.calibration?.revision ?? 0 };
      if (remote) try {
        result = await saveSensorCalibration(payload, result.revision, request.signal);
        storedRemotely = true;
      } catch { /* Keep the validated calibration in the local project on failure. */ }
      if (request.signal.aborted) return;
      onChange(sensor.id, { calibration: { ...result, payload, signature: JSON.stringify(payload), savedAt: new Date().toISOString(), storage: storedRemotely ? "SERVER" : "LOCAL" } });
      setMessage(storedRemotely ? "센서 보정값을 서버에 저장했습니다." : "센서 보정값을 로컬 구성에 보관했습니다. 프로젝트 저장·프로젝트 내보내기에 포함됩니다.");
    } catch (error) { if (!controller.current?.signal.aborted) setMessage(error.message); }
    finally { if (!controller.current?.signal.aborted) setBusy(false); }
  }
  return <div className={styles.content}>
    {section !== "calibration" && <>
    <label className={styles.field} data-setup-field="sensor-serial"><span>{label} 시리얼 번호{isImageOnlyBinding(sensor) ? " · 서버 영상 사용 시" : " · 필수"}</span><input required={!isImageOnlyBinding(sensor)} value={sensor.serialNumber ?? ""} disabled={busy} onChange={(event) => {
      const value = event.target.value.trim();
      if (value !== sensor.serialNumber) { setMessage(""); setTestFrame(null); setLookup(null); setResponse(null); onChange(sensor.id, sensorSerialChanges(value)); }
    }} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); void connect(); } }} /></label>
    {connected ? <div className={styles.sensorConnectionStatus} data-setup-field="sensor-lookup" role="status" aria-atomic="true">
      <div><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="m8 12 3 3 5-6" /></svg><strong>{demoConnection ? "테스트 연결 완료" : "연결 확인 완료"}</strong></div>
      <span>{testConnected ? "서버의 비전 테스트 영상입니다." : demoConnection ? "화면 검토용 가상 센서입니다." : isImageOnlyBinding(sensor) ? "이미지·텍스처에서 영상을 표시할 면과 범위를 선택하세요." : "설치 위치에서 센서를 배치하세요."}</span>
    </div> : <>
      <button type="button" data-setup-field="sensor-lookup" disabled={busy || !sensor.serialNumber?.trim()} onClick={() => connect()}>{busy ? "확인 중…" : "센서 확인"}</button>
      {!monitoringApiBase && !testId && <button type="button" disabled={busy || !sensor.serialNumber} onClick={() => connect(true)}>입력한 번호로 예시 센서 연결</button>}
    </>}
    {connected ? <dl className={styles.summary} aria-label="확인된 센서 연결">
      <div><dt>{demoConnection ? "예시 센서" : "센서 ID"}</dt><dd>{sensor.serverSensorId}</dd></div>
      {details?.status && <div><dt>등록 상태</dt><dd>{details.status === "ACTIVE" ? "활성" : details.status}</dd></div>}
      {details?.edgeNodeId != null && <div><dt>엣지 노드 ID</dt><dd>{details.edgeNodeId}</dd></div>}
      {details?.slotId != null && <div><dt>슬롯 ID</dt><dd>{details.slotId}</dd></div>}
      <div><dt>사용 설비</dt><dd>{equipment.name || equipment.id}</dd></div>
      {ultrasound && <>
        <div><dt>초음파{ultrasound.synthetic && " · 합성 시험"}</dt><dd>
          {Number.isFinite(ultrasound.value) && (!ultrasound.quality || ultrasound.quality === "GOOD")
            ? `${level.value.toFixed(1)} ${level.unit}`
            : ultrasound.loading ? "불러오는 중…" : ultrasound.status === "UNMAPPED" ? "연결 정보 없음" : "측정값 없음"}
        </dd></div>
        {ultrasound.measuredAt && <div><dt>측정 시각</dt><dd>{new Date(ultrasound.measuredAt).toLocaleString("ko-KR", { hour12: false })}</dd></div>}
      </>}
    </dl> : <p className={styles.help}>{testId ? "4번 카메라의 테스트 영상을 불러옵니다." : "센서 존재 여부와 다른 설비의 연결 여부를 확인합니다."}</p>}
    <SensorResponseDetails title={testId ? "테스트 영상 응답" : "센서 조회 응답"} response={response} />
    {connected && !demoConnection && <button type="button" disabled={busy || loading || !sensor.serialNumber?.trim()} onClick={() => connect()}>{busy || loading ? "조회 중…" : "최신 데이터 불러오기"}</button>}
    {dataError && <p role="alert" className={styles.help}>{dataError}</p>}
    {testConnected && <div className={styles.photo}>
      {testFrame && <>
        <img src={testFrame.url} alt="비전 카메라 테스트 영상" onError={() => {
          setTestFrame(null); setMessage("테스트 이미지를 불러오지 못했습니다. 다시 조회해 주세요.");
        }} />
        <small>촬영 시각 {new Date(testFrame.measuredAt).toLocaleString("ko-KR", { hour12: false })}</small>
      </>}
      <button type="button" disabled={busy} onClick={() => connect()}>{busy ? "조회 중…" : "테스트 영상 다시 조회"}</button>
    </div>}
    <p className={styles.help}>{serverVision ? "카메라 영상은 월드 왼쪽의 미리보기에서 확인하세요." : connected ? "다른 센서를 사용하려면 시리얼 번호를 변경하세요." : "에디터에서는 연결과 배치를 설정합니다. 실시간 값과 통신 상태는 뷰어에서 확인하세요."}</p>
    </>}
    {section !== "connection" && <>
    <label className={styles.check} data-setup-field="sensor-calibration"><input type="checkbox" required disabled={!hasReference} checked={confirmed} onChange={(event) => onChange(sensor.id, { calibrationConfirmed: event.target.checked, calibrationConfirmationModel: payload.model.version, calibrationConfirmationFrame: frameKey })} />위치·화각 수동 보정 확인 · 필수</label>
    <button type="button" disabled={busy || !sensor.serverSensorId || !hasReference} onClick={save}>보정값 저장{monitoringApiBase && !projectApiBase && sensor.dataSource !== "DEMO" ? "·서버 전송" : "·로컬"}</button>
    <button type="button" disabled={!hasReference} onClick={() => { try { downloadMonitoringJson("sensor-calibration.json", validateCalibration(payload)); setMessage("현재 보정 좌표를 내보냈습니다."); } catch (error) { setMessage(error.message); } }}>보정 좌표 내보내기</button>
    <p className={styles.help}>{!hasReference ? "센서 부착 위치에서 기준좌표를 선택하세요." : configured ? `보정 저장됨 · ${sensor.calibration.storage === "SERVER" ? "서버" : "브라우저"}` : "위치와 방향을 확인한 뒤 다시 저장하세요."}</p>
    </>}
    {message && <p role="status" className={styles.help}>{message}</p>}
  </div>;
}
