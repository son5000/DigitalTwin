import { useState } from "react";
import { observationViewName } from "../model/viewerPreset.js";
import styles from "./MonitoringSettingsPanel.module.css";

export default function VirtualCameraFields({ equipment, cameras, cameraController, points = [], onChange, onRemove, onOpen }) {
  const [notice, setNotice] = useState("");
  const [name, setName] = useState("");
  const [draftNames, setDraftNames] = useState({});
  const [selectedCameraId, setSelectedCameraId] = useState(null);
  const useCameraSelect = cameras.length >= 4;
  const activeCameraId = cameras.some((camera) => camera.id === selectedCameraId) ? selectedCameraId : cameras[0]?.id;
  function save() {
    const controller = cameraController?.current;
    if (!controller?.ready() || controller.equipmentId !== equipment.id) { setNotice("설비 모델이 로드된 뒤 시점을 저장하세요."); return; }
    const label = name.trim() || `관측 시점 ${cameras.length + 1}`;
    const camera = { id: crypto.randomUUID(), name: label, view: controller.capture(), doorState: controller.captureDoorState() };
    onChange([...cameras, camera]); setSelectedCameraId(camera.id); setName(""); setNotice(`‘${label}’ 시점을 저장했습니다.`);
  }
  function remove(cameraId) {
    if (!onRemove(cameraId)) return;
    const index = cameras.findIndex((camera) => camera.id === cameraId);
    const remaining = cameras.filter((camera) => camera.id !== cameraId);
    if (cameraId === activeCameraId) setSelectedCameraId(remaining[Math.min(index, remaining.length - 1)]?.id ?? null);
    setNotice("관측 시점을 삭제했습니다.");
  }
  return <section className={styles.settingsGroup} data-setup-field="virtual-camera-add" aria-label="관측 시점 설정">
    <div className={styles.sectionHeading}><strong>관측 시점</strong><span>{cameras.length}개</span></div>
    <p className={styles.help}>문을 원하는 상태로 열거나 닫고 3D 월드를 이동한 뒤 저장하세요. 시점과 문 상태를 함께 기억하며 이미지는 선택할 때 생성합니다.</p>
    <label className={styles.field}><span>시점 이름</span><input value={name} maxLength={80} placeholder={`관측 시점 ${cameras.length + 1}`} onChange={(event) => setName(event.target.value)} /></label>
    <button type="button" className={styles.primaryAction} onClick={save}>현재 시점 추가</button>
    {notice && <p className={styles.help} role="status">{notice}</p>}
    {cameras.length > 0 && <div className={styles.roiEditor}>
      {useCameraSelect && <label className={styles.field}><span>등록된 시점</span>
        <select value={activeCameraId} onChange={(event) => setSelectedCameraId(event.target.value)}>
          {cameras.map((camera, index) => <option key={camera.id} value={camera.id}>{index + 1}. {observationViewName(camera.name)}</option>)}
        </select>
      </label>}
      {cameras.map((camera, index) => (!useCameraSelect || camera.id === activeCameraId) && <div key={camera.id} className={styles.settingsGroup}>
      <div className={styles.field}>
        <div className={styles.virtualCameraHeader}>
          <label htmlFor={`virtual-camera-name-${camera.id}`}>{index + 1}. 이름</label>
          <button type="button" onClick={() => remove(camera.id)}>삭제</button>
        </div>
        <input id={`virtual-camera-name-${camera.id}`} value={draftNames[camera.id] ?? observationViewName(camera.name)} maxLength={80}
        onChange={(event) => setDraftNames((current) => ({ ...current, [camera.id]: event.target.value }))}
        onBlur={() => { const next = draftNames[camera.id]?.trim(); if (next) onChange(cameras.map((item) => item.id === camera.id ? { ...item, name: next } : item)); setDraftNames((current) => { const copy = { ...current }; delete copy[camera.id]; return copy; }); }} />
      </div>
      {camera.doorState && <p className={styles.help}>문 상태 · {camera.doorState.frontOpen.map((open, i) => `앞 ${i + 1} ${open ? "열림" : "닫힘"}`).concat(camera.doorState.rearOpen.map((open, i) => `뒤 ${i + 1} ${open ? "열림" : "닫힘"}`)).join(" · ")}</p>}
      <div className={styles.virtualCameraActions}>
        <button type="button" onClick={() => onOpen(camera.id)}>시점 확인</button>
        <button type="button" disabled={points.some((point) => point.virtualCameraRegion?.cameraId === camera.id)} onClick={() => { const controller = cameraController?.current; if (!controller?.ready() || controller.equipmentId !== equipment.id) { setNotice("설비 모델이 로드된 뒤 시점을 갱신하세요."); return; } const view = controller.capture(); onChange(cameras.map((item) => item.id === camera.id ? { ...item, view, doorState: controller.captureDoorState() } : item)); }}>현재 시점으로 갱신</button>
      </div>
      {points.some((point) => point.virtualCameraRegion?.cameraId === camera.id) && <p className={styles.help}>시점을 변경하려면 먼저 관심 영역을 삭제하세요. 관측 시점을 삭제하면 등록된 관심 영역도 함께 삭제됩니다.</p>}
    </div>)}</div>}
  </section>;
}
