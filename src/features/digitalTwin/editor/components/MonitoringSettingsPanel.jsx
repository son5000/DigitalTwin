import { cameraPlacementChanges, capabilityChanges, connectionModeChanges, connectionRows, deviceCapabilities } from "../model/sensorConnections.js";
import ObservationRoiFields from "./ObservationRoiFields";
import SensorProjectionFields from "./SensorProjectionFields";
import SensorMountFields from "./SensorMountFields";
import UltrasonicArrayFields from "./UltrasonicArrayFields";
import SensorAlignmentFields from "./SensorAlignmentFields";
import { planSensorAlignment } from "../model/sensorAlignment.js";
import { isImageOnlyBinding } from "../model/visionSurfaceBinding.js";
import SensorHeatmapFields from "./SensorHeatmapFields";
import { flipSensorRotation } from "../three/sensorCamera";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";

import {
  SENSOR_DEVICE_CAPABILITIES, getSensorCapabilities, sensorCapabilityLabel, sensorHasImaging, getSensorMarkerDiameter, sortSensorsForEditing,
} from "@/features/digitalTwin/editor/model/equipmentDetailModel";
import { UNIFIED_EQUIPMENT_TEMPLATE_MAP } from "@/features/digitalTwin/editor/constants/unifiedEquipmentCatalog";
import { CloseIcon } from "@/components/icons";

import NumericField from "./NumericField";
import { NumericFieldPrecisionContext } from "./numericFieldPrecision.js";
import { SETUP_REQUIREMENTS, canSkipEquipmentSetupStep, getEquipmentModelMode, getEquipmentSetup, getEquipmentSetupSteps, updateEquipmentSetup, getSetupStepValidation } from "../model/equipmentSetup";
import styles from "./MonitoringSettingsPanel.module.css";
import SensorConnectionFields from "./SensorConnectionFields";
import EquipmentAssetFilesPanel, { EquipmentAssetFilesDetails } from "./EquipmentAssetFilesPanel";
import EquipmentModelSetupPanel from "./EquipmentModelSetupPanel";
import { equipmentScanBindings } from "../model/equipmentScanBindings.js";
import VirtualCameraFields from "./VirtualCameraFields";
import { observationViewName } from "../model/viewerPreset.js";
import { missingPointOwner, usesCapability } from "../model/monitoringRelations.js";

const STATUS_TEXT = { DONE: "완료", SKIPPED: "건너뜀", PENDING: "미완료" };

function confirmRemoval(title, plan) {
  const { cameraNames, pointCount, siblingCount } = plan;
  const names = cameraNames.slice(0, 3).map(observationViewName).join(", ") + (cameraNames.length > 3 ? " 외 " + (cameraNames.length - 3) + "개" : "");
  return window.confirm([title,
    cameraNames.length && `관측 시점 ${cameraNames.length}개 (${names})`,
    pointCount && `관심 영역 ${pointCount}개와 측정 설정이 함께 삭제됩니다.`,
    siblingCount && `이 중 ${siblingCount}개는 같은 관측 시점에 등록된 다른 관심 영역입니다.`,
    "서버에 등록된 실제 센서는 유지됩니다.",
  ].filter(Boolean).join("\n"));
}

export default function MonitoringSettingsPanel({
  projectName, onProjectNameChange,
  equipment, selectedEquipmentId, singleEquipment = false, assetBindings, sensorBindings, observationPoints,
  selectedAsset: assetSelection, selectedPoint: pointSelection, selectedSensor: sensorSelection,
  onUpdateAsset, onRemoveAsset,
  onSelectPoint, onUpdatePoint, onRemovePoint,
  onAddSensor, onSelectSensor, onUpdateSensor, onUpdateSensors, onRemoveMonitoringItems,
  workspaceViewControllerRef, cameraController, onUpdateEquipment, onUploadAssetFiles, onTexturePendingChange, viewerPreset, onEquipmentRepresentationChange, onViewerPresetChange, onStartInitialViewFraming, onRequestSave, saveDisabled = false, uploadNotice, onClose,
}) {
  const [sensorCount, setSensorCount] = useState(1);
  const [sensorSort, setSensorSort] = useState("asc");
  const [applyHeatmapToAll, setApplyHeatmapToAll] = useState(true);
  const [requestedSensorSection, setSensorSection] = useState("TEXTURE");
  const sensorSection = isImageOnlyBinding(sensorSelection) && ["PLACEMENT", "HEATMAP"].includes(requestedSensorSection) ? "CONNECTION" : requestedSensorSection;
  const [photoError, setPhotoError] = useState("");
  const [uploading, setUploading] = useState(false);
  const [stepError, setStepError] = useState(null);
  const [coordinateFramePending, setCoordinateFramePending] = useState(false);
  const handleCoordinateFramePendingChange = useCallback((pending) => {
    setCoordinateFramePending(pending);
    if (!pending) setStepError((current) => current?.target === "coordinate-frame" ? null : current);
  }, []);
  const [sensorRemovalNotice, setSensorRemovalNotice] = useState("");
  const [cameraInfo, setCameraInfo] = useState(null);
  const [cameraNotice, setCameraNotice] = useState("");
  const [observationCameraId, setObservationCameraId] = useState("");
  const sensorSelectRef = useRef(null);
  const sensorSelectId = useId();
  const previousProjectName = useRef(projectName);
  const panelRef = useRef(null);
  const errorId = useId();
  const selectedEquipment = equipment.find((item) => item.id === selectedEquipmentId) ?? null;
  const scopedAssets = useMemo(() => assetBindings.filter((item) => item.equipmentId === selectedEquipment?.id), [assetBindings, selectedEquipment?.id]);
  const scopedSensors = useMemo(() => sensorBindings.filter((item) => item.equipmentIds.includes(selectedEquipment?.id)), [selectedEquipment?.id, sensorBindings]);
  const sensorOptions = useMemo(() => sortSensorsForEditing(scopedSensors, sensorSort), [scopedSensors, sensorSort]);
  const scopedPoints = useMemo(() => observationPoints.filter((item) => item.equipmentId === selectedEquipment?.id), [observationPoints, selectedEquipment?.id]);
  const reviewEquipmentId = selectedEquipment?.id;
  const reviewStep = selectedEquipment ? getEquipmentSetup(selectedEquipment, scopedAssets).currentStep : null;
  const reviewSavedView = reviewEquipmentId && viewerPreset?.equipmentViews?.[reviewEquipmentId];

  useEffect(() => {
    if (!reviewEquipmentId || reviewStep !== "REVIEW") return;
    let frame;
    let attempts = 0;
    const showStartView = () => {
      const controller = cameraController?.current;
      if (controller?.equipmentId === reviewEquipmentId && controller.ready()) {
        if (reviewSavedView) controller.preview(reviewSavedView);
        else controller.fit();
        setCameraInfo(controller.capture());
      } else if (attempts++ < 120) frame = requestAnimationFrame(showStartView);
    };
    frame = requestAnimationFrame(showStartView);
    return () => cancelAnimationFrame(frame);
  }, [cameraController, reviewEquipmentId, reviewStep, reviewSavedView]);

  useEffect(() => {
    if (!stepError || stepError.equipmentId !== selectedEquipment?.id
      || stepError.step !== getEquipmentSetup(selectedEquipment, scopedAssets).currentStep
      || (stepError.sensorId && stepError.sensorId !== sensorSelection?.id)
      || (stepError.pointId && stepError.pointId !== pointSelection?.id)) return;
    const panel = panelRef.current;
    const target = [...panel.querySelectorAll("[data-setup-field]")].find((element) => element.dataset.setupField === stepError.target);
    if (!target) return;
    // Open every enclosing disclosure before measuring; never scroll the world.
    for (let parent = target; parent && parent !== panel; parent = parent.parentElement) {
      if (parent.tagName === "DETAILS") parent.open = true;
    }
    target.dataset.validationError = "true";
    const control = target.matches("input,select,button,textarea") ? target : target.querySelector("input:not(:disabled),select:not(:disabled),button:not(:disabled),textarea:not(:disabled),summary");
    const focus = control ?? target;
    if (!control) target.tabIndex = -1;
    focus.setAttribute("aria-invalid", "true"); focus.setAttribute("aria-describedby", errorId);
    const request = requestAnimationFrame(() => {
      const host = panel.closest("[data-editor-panel]");
      // Browser focus/automation can scroll overflow:hidden dock ancestors.
      // Reset only this inspector's wrappers before positioning its own scroller.
      for (let wrapper = panel.parentElement; wrapper && host?.contains(wrapper); wrapper = wrapper.parentElement) wrapper.scrollTop = 0;
      let scroll = target.parentElement;
      while (scroll && scroll !== panel && !/(auto|scroll)/.test(getComputedStyle(scroll).overflowY)) scroll = scroll.parentElement;
      scroll ??= panel;
      const offset = target.getBoundingClientRect().top - scroll.getBoundingClientRect().top;
      scroll.scrollTo({ top: scroll.scrollTop + offset - 64, behavior: "instant" });
      focus.focus({ preventScroll: true });
    });
    return () => {
      cancelAnimationFrame(request); delete target.dataset.validationError;
      focus.removeAttribute("aria-invalid"); focus.removeAttribute("aria-describedby");
    };
  }, [stepError, selectedEquipment, scopedAssets, sensorSelection?.id, pointSelection?.id, sensorSection, errorId]);

  if (!selectedEquipment) return <section className={styles.panel}><div className={styles.emptyState}><strong>관측 설비를 등록하세요</strong><p>상단 ‘설비 추가’에서 카탈로그 설비를 선택하거나 OBJ·PLY·GLB 파일을 직접 등록할 수 있습니다.</p></div></section>;
  const selectedAsset = scopedAssets.find((item) => item.id === assetSelection?.id);
  const activeScans = equipmentScanBindings(selectedEquipment, scopedAssets);
  const modelAsset = activeScans.find((item) => item.id === selectedAsset?.id) ?? activeScans.at(-1);
  const selectedSensor = scopedSensors.find((item) => item.id === sensorSelection?.id);
  const selectedKinds = selectedSensor ? deviceCapabilities(selectedSensor) : [];
  const selectedPoint = scopedPoints.find((item) => item.id === pointSelection?.id);
  const virtualCameras = viewerPreset?.virtualCameras?.[selectedEquipment.id] ?? [];
  const activeObservationCameraId = virtualCameras.some((camera) => camera.id === observationCameraId) ? observationCameraId : virtualCameras[0]?.id ?? "";
  const activeSteps = getEquipmentSetupSteps(selectedEquipment, scopedAssets);
  const modelMode = getEquipmentModelMode(selectedEquipment, scopedAssets);
  const setup = getEquipmentSetup(selectedEquipment, scopedAssets);
  const tab = setup.currentStep;
  const canSkipStep = canSkipEquipmentSetupStep(tab, { equipment: selectedEquipment, sensors: scopedSensors, points: scopedPoints, viewerPreset });
  const stepIndex = activeSteps.findIndex((step) => step.id === tab);
  const step = activeSteps[stepIndex];
  const setupContext = { equipment: selectedEquipment, assets: scopedAssets, sensors: scopedSensors, points: scopedPoints, viewerPreset, coordinateFramePending };
  function saveReview() {
    // A review may remain unfinished without blocking the project save.
    if (!getSetupStepValidation("REVIEW", setupContext)) {
      onUpdateEquipment?.({ metadata: { detailSetup: updateEquipmentSetup(selectedEquipment, "REVIEW", "DONE", scopedAssets) } });
    }
    onRequestSave?.();
  }
  function setStep(id, status) {
    const issue = status === "DONE" ? getSetupStepValidation(id, setupContext) : null;
    setStepError(issue ? { ...issue, equipmentId: selectedEquipment.id } : null);
    if (issue) {
      if (issue.sensorId) onSelectSensor(issue.sensorId);
      if (issue.pointId) onSelectPoint(issue.pointId);
      if (issue.section) setSensorSection(issue.section);
      if (issue.step !== tab) onUpdateEquipment?.({ metadata: { detailSetup: updateEquipmentSetup(selectedEquipment, issue.step, undefined, scopedAssets) } });
      return false;
    }
    onUpdateEquipment?.({ metadata: { detailSetup: updateEquipmentSetup(selectedEquipment, id, status, scopedAssets) } });
    return true;
  }
  function cameraAction(action, value) {
    const controller = cameraController?.current;
    if (controller?.equipmentId !== selectedEquipment.id || !controller.ready()) {
      setCameraNotice("모델을 불러온 뒤 시작 화면을 설정하세요.");
      return;
    }
    controller[action]?.(value);
    setCameraInfo(controller.capture());
    setCameraNotice("");
  }
  function startViewFraming() {
    const controller = cameraController?.current;
    if (controller?.equipmentId !== selectedEquipment.id || !controller.ready()) {
      setCameraNotice("모델을 불러온 뒤 시작 화면을 설정하세요.");
      return;
    }
    onStartInitialViewFraming?.(selectedEquipment.id);
    setCameraNotice("");
  }
  function uploadPhoto(event) {
    const file = event.target.files?.[0]; event.target.value = "";
    if (!file) return;
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 2 * 1024 * 1024) { setPhotoError("JPG·PNG·WebP, 2MB 이하 사진을 선택하세요."); return; }
    setPhotoError("");
    const reader = new FileReader();
    reader.onload = () => onUpdateEquipment?.({ metadata: { representativeImage: reader.result } });
    reader.onerror = () => setPhotoError("사진을 읽지 못했습니다.");
    reader.readAsDataURL(file);
  }

  async function uploadFile(event) {
    const files = Array.from(event.target.files ?? []);
    if (!files.length) return;
    event.target.value = "";
    setUploading(true);
    try { await onUploadAssetFiles?.(selectedEquipment.id, files, { bindingId: modelAsset?.id, scanSlot: modelAsset?.scanSlot }); } finally { setUploading(false); }
  }

  return <section ref={panelRef} className={styles.panel} onChangeCapture={() => setStepError(null)}>
    <header>
      <div className={styles.panelHeading}><span>{stepIndex + 1} / {activeSteps.length} 단계 · 완료 {setup.completed}/{activeSteps.length} · 건너뜀 {setup.skipped}</span><h2>{selectedEquipment.name || "새 관측 설비"}</h2></div>
      {onClose && <button type="button" className={styles.panelClose} aria-label="설비 상세 닫기" onClick={onClose}><CloseIcon size={18} /></button>}
      <progress aria-label="설비 설정 완료 단계" value={setup.completed} max={activeSteps.length} />
    </header>
    <label className={styles.stepPicker}>
      <span>설정 단계</span>
      <select value={tab} onChange={(event) => setStep(event.target.value)}>
        {activeSteps.map(({ id, label }, index) => <option key={id} value={id} disabled={singleEquipment && selectedEquipment.metadata?.initialModelPending && id !== "BASIC" && setup.steps.BASIC !== "DONE"}>{index + 1}. {label} · {STATUS_TEXT[setup.steps[id]]}</option>)}
      </select>
    </label>
    <NumericFieldPrecisionContext value={["ASSET", "SCAN", "SENSOR", "VIRTUAL_CAMERA"].includes(tab) ? 2 : null}>
    <div className={styles.stepBody} key={tab}>
    <p className={styles.stepDescription} data-setup-field="step-start">{tab === "BASIC" && singleEquipment ? "관측할 설비의 기본 정보를 먼저 입력하세요. 모델 구성과 파일은 다음 단계에서 정합니다." : tab === "ASSET" && selectedEquipment.metadata?.initialModelPending ? "스캔, 외관 도형 또는 두 방식을 함께 사용할지 먼저 선택하세요." : tab === "ASSET" ? modelMode === "SCAN" ? "스캔 파일의 실제 크기와 설치 위치를 맞추고 관제 표시를 설정하세요." : modelMode === "BOTH" ? "외관 도형을 선택하고 관제 표시를 설정하세요. 스캔은 다음 단계에서 연결합니다." : "외관 도형을 선택하고 크기와 기준좌표를 확인하세요." : step.description}</p>
    <p className={styles.requirements}>{tab === "BASIC" && singleEquipment ? "필수: 설비명. 대표 사진·제조사 등은 선택 사항이며 모델은 다음 단계에서 등록합니다." : tab === "ASSET" && selectedEquipment.metadata?.initialModelPending ? "필수: 관측 방식을 선택하세요." : tab === "ASSET" && modelMode === "BOTH" ? "외관 도형과 문을 설정하세요. 스캔 파일은 다음 단계에서 연결합니다." : tab === "ASSET" && modelMode === "SCAN" ? "스캔 파일을 등록하고 실제 크기·방향·위치와 기준좌표를 확인하세요." : tab === "ASSET" ? "외관의 실제 크기와 기준좌표를 확인하세요." : SETUP_REQUIREMENTS[tab]}</p>

    {tab === "BASIC" ? <div className={styles.content}>
      <fieldset className={styles.settingsGroup}><legend>설비 기본 정보</legend>
      <label className={styles.field}>
        <span>프로젝트명</span>
        <input value={projectName} maxLength={100} required
          onFocus={() => { previousProjectName.current = projectName; }}
          onChange={(event) => onProjectNameChange(event.target.value)}
          onBlur={(event) => onProjectNameChange(event.target.value.trim() || previousProjectName.current)} />
      </label>
      {[["name", "설비명"], ["model", "모델명"], ["manufacturer", "제조사"], ["serialNumber", "일련번호"], ["assetTag", "자산 번호"]].map(([key, label]) => <label className={styles.field} key={key} data-setup-field={key === "name" ? "equipment-name" : undefined}><span>{label}{key === "name" ? " · 필수" : ""}</span><input required={key === "name"} placeholder={key === "name" && singleEquipment ? "예: 주 펌프 01" : undefined} value={key === "name" ? selectedEquipment.name : selectedEquipment.metadata?.[key] ?? ""} onChange={(event) => onUpdateEquipment?.(key === "name" ? { name: event.target.value } : { metadata: { [key]: event.target.value } })} /></label>)}
      <label className={styles.field}><span>설비 설명</span><textarea value={selectedEquipment.metadata?.description ?? ""} onChange={(event) => onUpdateEquipment?.({ metadata: { description: event.target.value } })} /></label>
      <label className={styles.uploadButton}>대표 사진 등록 (2MB 이하)<input type="file" accept="image/jpeg,image/png,image/webp" onChange={uploadPhoto} /></label>
      {photoError && <p role="alert">{photoError}</p>}
      {selectedEquipment.metadata?.representativeImage && <div className={styles.photo}><img src={selectedEquipment.metadata.representativeImage} alt={`${selectedEquipment.name} 대표 사진`} /><button type="button" onClick={() => onUpdateEquipment?.({ metadata: { representativeImage: null } })}>사진 제거</button></div>}
      <dl className={styles.summary}><div><dt>설비 ID</dt><dd>{selectedEquipment.id}</dd></div><div><dt>템플릿</dt><dd>{UNIFIED_EQUIPMENT_TEMPLATE_MAP[selectedEquipment.shapeTemplateId]?.nameKo ?? selectedEquipment.shapeTemplateId}</dd></div><div><dt>층</dt><dd>{selectedEquipment.floorId}</dd></div><div><dt>연결 현황</dt><dd>자산 {scopedAssets.length} · 센서 {scopedSensors.length} · 관심 영역 {scopedPoints.length}</dd></div></dl>
      </fieldset>
      {!singleEquipment && <div data-setup-field="model-files"><EquipmentAssetFilesPanel key={[modelAsset?.id, modelAsset?.assetId, modelAsset?.relatedSourceKey, modelAsset?.textureSourceKey].join(":")} binding={modelAsset} onUpdateAsset={onUpdateAsset} onUpload={uploadFile} uploading={uploading} uploadNotice={uploadNotice} /></div>}
    </div> : null}

    {["ASSET", "SCAN"].includes(tab) ? <div className={styles.content}><EquipmentModelSetupPanel phase={tab} onTexturePendingChange={onTexturePendingChange} singleEquipment={singleEquipment} equipment={selectedEquipment} binding={modelAsset} bindings={scopedAssets} onUpdateEquipment={onUpdateEquipment} onUpdateAsset={onUpdateAsset} onRemoveAsset={onRemoveAsset} onUploadAssetFiles={onUploadAssetFiles} viewerPreset={viewerPreset} onViewerPresetChange={onViewerPresetChange} onEquipmentRepresentationChange={onEquipmentRepresentationChange} cameraController={cameraController} onCoordinateFramePendingChange={handleCoordinateFramePendingChange} /></div> : null}
    {singleEquipment && modelAsset && (tab === "SCAN" || tab === "ASSET" && modelMode === "SCAN") &&
      <EquipmentAssetFilesDetails className={styles.optionalModelSettings} summary="등록된 모델·재질·텍스처 파일 관리">
        <EquipmentAssetFilesPanel key={[modelAsset.id, modelAsset.assetId, modelAsset.relatedSourceKey, modelAsset.textureSourceKey].join(":")}
          binding={modelAsset} onUpdateAsset={onUpdateAsset} uploading={uploading} uploadNotice={uploadNotice} showUpload={false} />
      </EquipmentAssetFilesDetails>}

    {tab === "REVIEW" ? <div className={styles.content}>
      <section className={styles.finalView} aria-labelledby="final-view-title">
        <span className={styles.finalViewEyebrow}>최초 관제 화면</span>
        <h3 id="final-view-title">고객 뷰어는 이 구도로 시작합니다</h3>
        <p>왼쪽에서 설비가 보일 방향과 크기를 확인하세요. {reviewSavedView ? "지정한 시점이 뷰어를 열 때 적용됩니다." : "별도 시점을 지정하지 않으면 설비 전체가 보이도록 맞춥니다."}</p>
        <div className={styles.finalViewActions}>
          <button type="button" onClick={startViewFraming}>{reviewSavedView ? "다른 시작 화면 지정" : "시작 화면 직접 지정"}</button>
          {reviewSavedView && <button type="button" onClick={() => cameraAction("preview", reviewSavedView)}>지정한 화면 다시 보기</button>}
        </div>
        <details className={styles.finalViewTools}><summary>시점 조정 도구</summary>
          <p>원하는 방향과 배율로 맞춘 뒤 시작 화면을 지정하세요. 확정할 때는 설정 패널이 닫힌 전체 화면에서 확인합니다.</p>
          <div className={styles.actionRow}>{[["front", "정면"], ["back", "후면"], ["left", "좌측"], ["right", "우측"], ["top", "위에서"]].map(([value, label]) => <button type="button" key={value} onClick={() => cameraAction("direction", value)}>{label}</button>)}<button type="button" onClick={() => cameraAction("fit")}>모델 전체 맞춤</button><button type="button" onClick={() => cameraAction("zoom", 1.2)}>확대 +</button><button type="button" onClick={() => cameraAction("zoom", 1 / 1.2)}>축소 −</button></div>
          <NumericField displayPrecision={2} label="화면 배율" unit="배" min={0.1} step={0.1} value={cameraInfo?.zoom ?? reviewSavedView?.zoom ?? 1} onChange={(value) => cameraAction("zoomLevel", value)} />
          <NumericField displayPrecision={2} label="카메라 화각" unit="°" min={10} value={cameraInfo?.fov ?? reviewSavedView?.fov ?? 60} onChange={(value) => cameraAction("fov", Math.max(10, Math.min(100, value)))} />
          {reviewSavedView && <button type="button" onClick={() => { onViewerPresetChange({ equipmentViews: { ...viewerPreset?.equipmentViews, [selectedEquipment.id]: null } }); setCameraInfo(null); setCameraNotice("시작 화면을 기본 맞춤으로 변경했습니다."); }}>기본 맞춤 화면 사용</button>}
        </details>
        {cameraNotice && <p role="status">{cameraNotice}</p>}
      </section>
      {onRequestSave && <p className={styles.finalSavePrompt}>이 시작 구도와 연결 정보를 저장하시겠습니까?</p>}
      <div className={styles.review}>{activeSteps.slice(0, -1).map(({ id, label }) => {
        const issue = setup.steps[id] === "DONE" ? getSetupStepValidation(id, { equipment: selectedEquipment, assets: scopedAssets, sensors: scopedSensors, points: scopedPoints, viewerPreset }) : null;
        return <button type="button" key={id} onClick={() => setStep(issue?.step ?? id)}>
          <span>{label} · {issue ? "재확인 필요" : STATUS_TEXT[setup.steps[id]]} →</span>
          {issue && <small>{issue.message}</small>}
        </button>;
      })}</div>
      <p className={styles.help}>연결 정보를 확인하세요. 설정을 완료한 뒤 실제 측정값이 들어오는지도 확인해야 합니다.</p>
      <dl className={styles.summary}><div><dt>센서</dt><dd>{scopedSensors.length}개 · 서버 식별 완료 {scopedSensors.filter((sensor) => connectionRows(sensor).every((row) => row.serverSensorId)).length}개</dd></div><div><dt>관심 영역</dt><dd>{scopedPoints.length}개 · 표시 항목 {scopedPoints.reduce((n, point) => n + (point.measurements?.filter((item) => item.visible).length ?? 0), 0)}개</dd></div></dl>
    </div> : null}

    {tab === "SENSOR" ? <div className={styles.content}>
      <div className={styles.field}>
        <div className={styles.sensorPickerHeader}>
          <label htmlFor={sensorSelectId}>편집할 센서 · {sensorOptions.length}개</label>
          <div className={styles.sensorSort} role="group" aria-label="센서 종류별 이름 정렬">
            <button type="button" aria-pressed={sensorSort === "asc"} onClick={() => setSensorSort("asc")}>오름차순</button>
            <button type="button" aria-pressed={sensorSort === "desc"} onClick={() => setSensorSort("desc")}>내림차순</button>
          </div>
        </div>
        <select id={sensorSelectId} ref={sensorSelectRef} value={selectedSensor?.id ?? ""} onChange={(event) => { onSelectSensor(event.target.value); setSensorRemovalNotice(""); }}>
          <option value="" disabled>센서를 선택하세요</option>
          {sensorOptions.map((sensor) => <option key={sensor.id} value={sensor.id}>{sensor.name} · {sensorCapabilityLabel(sensor)}</option>)}
        </select>
      </div>
      {selectedSensor && onRemoveMonitoringItems && <button type="button" className={styles.sensorRemoveAction} onClick={() => {
        if (!onRemoveMonitoringItems({ sensorId: selectedSensor.id },
          (plan) => confirmRemoval(`‘${selectedSensor.name}’ 센서와 연결된 구성을 삭제할까요?`, plan))) return;
        onSelectSensor(sensorOptions.find((sensor) => sensor.id !== selectedSensor.id)?.id ?? null);
        setStepError(null);
        setSensorRemovalNotice(`‘${selectedSensor.name}’ 센서를 제거했습니다. 변경 사항은 프로젝트를 저장해 보관하세요.`);
        sensorSelectRef.current?.focus();
      }}>선택 센서 제거</button>}
      {sensorRemovalNotice && <p className={styles.help} role="status">{sensorRemovalNotice}</p>}
      <details className={styles.settingsGroup} data-setup-field="sensor-add" open={scopedSensors.length === 0 ? true : undefined}><summary>센서 추가</summary>
        <NumericField displayPrecision={0} label="추가할 센서 수" min={1} step={1} value={sensorCount} onChange={(value) => setSensorCount(Math.max(1, Math.min(50, Math.floor(value))))} />
        <div className={styles.sensorKinds}>{Object.entries(SENSOR_DEVICE_CAPABILITIES).map(([kind, label]) =>
          <button key={kind} type="button" onClick={() => {
            onAddSensor(selectedEquipment.id, kind, sensorCount);
            setSensorSection("CONNECTION");
          }}>{label}</button>)}</div>
      </details>
      {selectedSensor && <>
        <nav className={styles.sensorNavigation} aria-label="센서 설정 항목">
          {[["CONNECTION", "센서 연결"], ...(!isImageOnlyBinding(selectedSensor) ? [["PLACEMENT", "설치 위치"]] : []), ["TEXTURE", "이미지·텍스처"], ...(getSensorCapabilities(selectedSensor).includes("ULTRASONIC") ? [["HEATMAP", "소음 히트맵"]] : [])].map(([value, label]) => <button type="button" key={value} aria-pressed={sensorSection === value} onClick={() => setSensorSection(value)}>{label}</button>)}
        </nav>
        {sensorSection === "CONNECTION" && <fieldset className={styles.settingsGroup}><legend>센서 정보·서버 연결</legend>
          <label className={styles.field} data-setup-field="sensor-name"><span>센서 이름 · 필수</span><input required value={selectedSensor.name} onChange={(event) => onUpdateSensor(selectedSensor.id, { name: event.target.value })} /></label>
          {!isImageOnlyBinding(selectedSensor) && <details className={styles.transformDetails}>
            <summary>측정 기능 · {selectedKinds.map((key) => SENSOR_DEVICE_CAPABILITIES[key]).join(", ") || "기능 선택"}</summary>
            <div className={styles.checkGrid}>{Object.entries(SENSOR_DEVICE_CAPABILITIES).map(([key, label]) =>
              <label className={styles.check} key={key}><input type="checkbox" checked={selectedKinds.includes(key)}
                disabled={selectedKinds.length === 1 && selectedKinds.includes(key)}
                onChange={(event) => {
                  if (!event.target.checked && observationPoints.some((point) => usesCapability(point, selectedSensor.id, key))) {
                    setSensorRemovalNotice(`${label} 기능을 사용 중인 관심 영역이 있습니다. 먼저 해당 관심 영역을 삭제하거나 관측 항목을 변경하세요.`);
                    return;
                  }
                  setSensorRemovalNotice("");
                  const capabilities = getSensorCapabilities(selectedSensor);
                  onUpdateSensor(selectedSensor.id, capabilityChanges(selectedSensor,
                    event.target.checked ? [...capabilities, key] : capabilities.filter((value) => value !== key)));
                }} />{label}</label>)}</div>
          </details>}
          {selectedKinds.length === 1 && selectedKinds[0] === "VISION" && <label className={styles.field}>
            <span>비전 카메라 사용 방식</span>
            <select value={selectedSensor.placementMode} onChange={(event) =>
              onUpdateSensor(selectedSensor.id, cameraPlacementChanges(selectedSensor, selectedEquipment, event.target.value === "IMAGE_ONLY"))}>
              <option value="PLACED">월드에 카메라 배치</option>
              <option value="IMAGE_ONLY">비전 영상만 연결</option>
            </select>
          </label>}
          {isImageOnlyBinding(selectedSensor) && <p className={styles.help}>설치 위치 없이 서버 영상이나 이미지를 면에 표시합니다.</p>}
          {selectedKinds.length > 1 && <label className={styles.field}><span>시리얼 번호</span>
            <select value={selectedSensor.capabilityConnections ? "SEPARATE" : "SHARED"} onChange={(event) => {
              const separate = event.target.value === "SEPARATE";
              if (!separate && connectionRows(selectedSensor).slice(1).some((row) => row.serialNumber)
                && !window.confirm(`${SENSOR_DEVICE_CAPABILITIES[selectedKinds[0]]}의 번호를 공통으로 사용하고 나머지 연결을 해제할까요?`)) return;
              onUpdateSensor(selectedSensor.id, connectionModeChanges(selectedSensor, separate));
            }}>
              <option value="SHARED">공통 번호 사용</option>
              <option value="SEPARATE">기능별 번호 입력</option>
            </select>
          </label>}
          {connectionRows(selectedSensor).map((row) => {
            const kind = selectedSensor.capabilityConnections ? row.deviceKind : null;
            return <SensorConnectionFields key={`${row.id}:${kind || "shared"}`} section="connection" sensor={row} equipment={selectedEquipment}
              label={kind ? SENSOR_DEVICE_CAPABILITIES[kind] : "센서"} sensors={sensorBindings.flatMap(connectionRows)} assets={scopedAssets}
              onChange={(id, values) => onUpdateSensor(id, kind ? { connectionKind: kind, values } : values)} />;
          })}
          {isImageOnlyBinding(selectedSensor) && <button type="button" className={styles.primaryAction}
            onClick={() => setSensorSection("TEXTURE")}>이미지 선택 및 배치</button>}
        </fieldset>}
        {sensorSection === "PLACEMENT" && !isImageOnlyBinding(selectedSensor) && <fieldset className={styles.settingsGroup}><legend>월드의 센서 설치 위치</legend>
          <p className={styles.help}>실제 설치 위치와 방향을 표시합니다. 비전 이미지의 크기·회전·적용면에는 영향을 주지 않습니다.</p>
          <SensorMountFields equipment={selectedEquipment} sensor={selectedSensor} onChange={onUpdateSensor} />
          {selectedKinds.includes("ULTRASONIC") && <UltrasonicArrayFields equipment={selectedEquipment} sensor={selectedSensor} sensors={scopedSensors} onChange={onUpdateSensor} />}
          <SensorAlignmentFields key={selectedEquipment.id} equipment={selectedEquipment} sensors={scopedSensors} selectedSensor={selectedSensor} onApply={onUpdateSensors} />
          <fieldset className={styles.settingsGroup}><legend>설치 방향</legend>
            <div className={styles.rangeGrid}>{["x", "y", "z"].map((axis) => <NumericField displayPrecision={2} key={axis} label={`${axis.toUpperCase()}축 회전`} unit="°" step={.1} value={(selectedSensor.rotation?.[axis] ?? 0) * 180 / Math.PI} onChange={(value) => onUpdateSensor(selectedSensor.id, { rotation: { [axis]: value * Math.PI / 180 } })} />)}</div>
            <div className={styles.actionRow}><button type="button" onClick={() => onUpdateSensor(selectedSensor.id, { rotation: flipSensorRotation(selectedSensor.rotation) })}>정면·후면 뒤집기</button><button type="button" onClick={() => {
              const result = planSensorAlignment(selectedEquipment, [selectedSensor], null, { applyPosition: false });
              if (result.patches[0]) onUpdateSensor(selectedSensor.id, result.patches[0].changes);
            }}>설비 안쪽으로 초기화</button></div>
          </fieldset>
          <NumericField displayPrecision={1} label="모형 표시 크기 · 가장 긴 변" unit="cm" min={0.5} step={0.5} value={getSensorMarkerDiameter(selectedSensor) * 100} onChange={(value) => onUpdateSensor(selectedSensor.id, { markerDiameter: Math.max(0.005, Math.min(2, value / 100)) })} />
          <details className={styles.transformDetails} data-setup-field="sensor-optics"><summary>장치 화각·설치 보정값 · 확인 필수</summary>
            {sensorHasImaging(selectedSensor) && <div className={styles.rangeGrid}><NumericField displayPrecision={2} label="화각" value={selectedSensor.fieldOfView} min={10} unit="°" onChange={(fieldOfView) => onUpdateSensor(selectedSensor.id, { fieldOfView })} /><NumericField displayPrecision={2} label="종횡비" value={selectedSensor.aspectRatio} min={0.2} onChange={(aspectRatio) => onUpdateSensor(selectedSensor.id, { aspectRatio })} /><NumericField displayPrecision={2} label="근거리" value={selectedSensor.near} min={0.01} unit="m" onChange={(near) => onUpdateSensor(selectedSensor.id, { near })} /><NumericField displayPrecision={2} label="관측 거리" value={selectedSensor.far} min={0.1} unit="m" onChange={(far) => onUpdateSensor(selectedSensor.id, { far })} /></div>}
            <SensorConnectionFields key={selectedSensor.id} section="calibration" sensor={selectedSensor} equipment={selectedEquipment} sensors={sensorBindings} assets={scopedAssets} onChange={onUpdateSensor} />
          </details>
        </fieldset>}
        {sensorSection === "HEATMAP" && (getSensorCapabilities(selectedSensor).includes("ULTRASONIC") ?
          <SensorHeatmapFields key={selectedSensor.id} sensor={selectedSensor} equipment={selectedEquipment}
            projectSensors={sensorBindings} applyToAll={applyHeatmapToAll} onApplyToAllChange={setApplyHeatmapToAll}
            onUpdateSensors={onUpdateSensors} onChange={onUpdateSensor} controller={workspaceViewControllerRef} />
          : <p className={styles.help}>센서 연결에서 초음파 기능을 선택하세요.</p>)}
        {sensorSection === "TEXTURE" && (sensorHasImaging(selectedSensor)
          ? <SensorProjectionFields key={selectedSensor.id} sensor={selectedSensor} equipment={selectedEquipment} assets={scopedAssets} onChange={onUpdateSensor} cameraController={cameraController} workspaceController={workspaceViewControllerRef} />
          : <p className={styles.help}>센서 연결에서 비전 또는 열화상 기능을 선택하면 이미지·텍스처를 설정할 수 있습니다.</p>)}
      </>}
    </div> : null}

    {tab === "VIRTUAL_CAMERA" && <div className={styles.content}>
      {scopedPoints.some((point) => missingPointOwner(point, scopedSensors, virtualCameras)) &&
        <button type="button" className={styles.sensorRemoveAction} onClick={() => onRemoveMonitoringItems(
          { equipmentId: selectedEquipment.id, cleanup: true },
          (plan) => confirmRemoval("센서나 관측 시점가 삭제된 관심 영역과 관련 설정을 정리할까요?", plan))}>
          연결이 끊긴 관심 영역 정리
        </button>}
      <VirtualCameraFields equipment={selectedEquipment}
      onRemove={(cameraId) => onRemoveMonitoringItems({ equipmentId: selectedEquipment.id, cameraId },
        (plan) => confirmRemoval("선택한 관측 시점를 삭제할까요?", plan))}
      cameras={viewerPreset?.virtualCameras?.[selectedEquipment.id] ?? []} cameraController={cameraController} points={scopedPoints}
      onChange={(cameras) => onViewerPresetChange?.({ virtualCameras: { ...viewerPreset?.virtualCameras, [selectedEquipment.id]: cameras } })}
      onOpen={(id) => workspaceViewControllerRef?.current?.openVirtualCamera(id)} /></div>}

    {tab === "POINT" && <section className={styles.settingsGroup} data-setup-field="roi-add" aria-label="관측 시점 선택">
      <div className={styles.sectionHeading}><strong>관측 시점</strong><span>{virtualCameras.length}개</span></div>
      {virtualCameras.length >= 3 ? <div className={styles.cameraSelectActions}>
        <label className={styles.field}><span>관측 시점</span><select value={activeObservationCameraId} onChange={(event) => setObservationCameraId(event.target.value)}>
          {virtualCameras.map((camera, index) => <option key={camera.id} value={camera.id}>{index + 1}. {observationViewName(camera.name)} · 관심 영역 {scopedPoints.filter((point) => point.virtualCameraRegion?.cameraId === camera.id).length}개</option>)}
        </select></label>
        <button type="button" onClick={() => workspaceViewControllerRef?.current?.openVirtualCamera(activeObservationCameraId)}>시점 확인</button>
      </div> : <div className={styles.cameraChoices}>{virtualCameras.map((camera) => <button type="button" key={camera.id} onClick={() => { setObservationCameraId(camera.id); workspaceViewControllerRef?.current?.openVirtualCamera(camera.id); }}>
        <span>{observationViewName(camera.name)}</span><small>관심 영역 {scopedPoints.filter((point) => point.virtualCameraRegion?.cameraId === camera.id).length}개</small>
      </button>)}</div>}
      {!virtualCameras.length && <p className={styles.help}>관측 시점 단계에서 시점을 추가하세요.</p>}
    </section>}
    {tab === "POINT" && <ObservationRoiFields virtualCameraOnly equipment={selectedEquipment} points={scopedPoints} selectedPoint={selectedPoint} sensors={scopedSensors} onSelect={onSelectPoint} onChange={onUpdatePoint} onRemove={onRemovePoint} />}

    </div>
    </NumericFieldPrecisionContext>
    <footer className={styles.stepFooter}>
      {stepError?.equipmentId === selectedEquipment.id && stepError.step === tab && <p id={errorId} role="alert">{stepError.message}</p>}
      {tab === "REVIEW" ? <div><button type="button" onClick={() => setStep(activeSteps[stepIndex - 1].id)}>이전 단계</button>{onRequestSave && <button type="button" disabled={uploading || saveDisabled} onClick={saveReview}>이대로 저장</button>}</div>
        : <div><button type="button" disabled={stepIndex === 0} onClick={() => setStep(activeSteps[stepIndex - 1].id)}>이전</button>{canSkipStep && <button type="button" onClick={() => setStep(tab, "SKIPPED")}>건너뛰기</button>}<button type="button" onClick={() => setStep(tab, "PENDING")}>다시 편집</button><button type="button" disabled={uploading} onClick={() => setStep(tab, "DONE")}>완료 후 다음</button></div>}
      {tab !== "REVIEW" && <small>{["SENSOR", "VIRTUAL_CAMERA", "POINT"].includes(tab) && !canSkipStep ? "등록된 항목이 있습니다. 확인을 마치거나 항목을 제거한 뒤 진행하세요." : "입력 후 프로젝트를 저장해 보관하세요."}</small>}
    </footer>
  </section>;
}
