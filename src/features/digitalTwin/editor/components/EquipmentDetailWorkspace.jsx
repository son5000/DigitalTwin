import { cloneElement, useEffect, useState } from "react";
import { DeferredEditorWorld } from "./EditorLoadingLayout";
import { getEquipmentModelMode, getEquipmentSetup, getEquipmentSetupSteps, updateEquipmentSetup } from "../model/equipmentSetup";
import SensorFramePreview from "./SensorFramePreview";
import { bindObservationMeasurements, hasGeneralTemperatureRule, hasConfiguredThermalMask, hasThermalMask, prepareGeneralThermalMapping } from "../model/observationSource.js";
import VirtualCameraViewport from "./VirtualCameraViewport.jsx";
import ObservationRoiFields from "./ObservationRoiFields.jsx";

import styles from "./EquipmentDetailWorkspace.module.css";

export default function EquipmentDetailWorkspace({
  workspaceViewControllerRef, cameraController, equipment, assetBindings = [], equipmentPicker, singleEquipment = false,
  equipmentList = [], onSelectEquipment, sensorBindings = [], observationPoints = [],
  listOpen, onCloseList, onSetupStepChange, worldView, selectedSensor,
  onAddEquipment, onAlignmentChange, pointOptions, viewerPreset,
  initialViewFraming = false, onConfirmInitialView, onCancelInitialView,
}) {
  const [viewChoice, setViewChoice] = useState(null);
  const [cameraMemory] = useState(() => new Map());
  const [cameraResetVersion, setCameraResetVersion] = useState(0);
  const [comparisonSensorId, setComparisonSensorId] = useState(null);
  const [activeVirtualCameraId, setActiveVirtualCameraId] = useState(null);
  const setupSteps = getEquipmentSetupSteps(equipment, assetBindings);
  const setup = getEquipmentSetup(equipment, assetBindings);
  const modelMode = getEquipmentModelMode(equipment, assetBindings);
  const sensorStep = setup.currentStep === "SENSOR";
  const selectedCameraPoint = observationPoints.find((point) => point.id === pointOptions?.selectedId
    && point.virtualCameraRegion?.cameraId === activeVirtualCameraId && point.equipmentId === equipment?.id);
  const [mappingNotice, setMappingNotice] = useState(null);
  function updateCameraPoint(id, changes) {
    const point = { ...selectedCameraPoint, ...changes };
    if ((changes.measurements || !Object.keys(changes).length) && hasGeneralTemperatureRule(point) && !hasConfiguredThermalMask(point.thermalBinding)) {
      const { binding, message } = prepareGeneralThermalMapping(point, cameraController?.current, activeVirtualCameraId);
      if (binding && binding !== point.thermalBinding) changes = { ...changes, thermalBinding: binding };
      setMappingNotice({ id, message });
    }
    if (Object.keys(changes).length) pointOptions?.onChange?.(id, changes);
  }
  const [placingRoi, setPlacingRoi] = useState(false);
  const viewKey = equipment?.id;
  const viewMode = viewChoice && viewChoice.key === viewKey ? viewChoice.mode : "SELECTED";
  function setViewMode(mode, resetCamera = true) {
    setViewChoice({ key: viewKey, mode });
    if (resetCamera) setCameraResetVersion((value) => value + 1);
  }
  const [query, setQuery] = useState("");
  const [locationFilter, setLocationFilter] = useState("");
  const filteredEquipment = equipmentList.filter((item) => (!locationFilter || item.locationLabel === locationFilter)
    && `${item.name} ${item.locationLabel}`.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
  const selectedIndex = equipmentList.findIndex((item) => item.id === equipment?.id);
  function selectEquipment(id) { setViewMode("SELECTED"); onSelectEquipment?.(id); }
  useEffect(() => {
    if (!workspaceViewControllerRef) return;
    const controller = { setView: (mode) => { setViewChoice({ key: viewKey, mode }); setCameraResetVersion((value) => value + 1); }, addEquipment: onAddEquipment,
      setSensorView: (sensorId) => { setViewChoice({ key: viewKey, mode: "SENSORS" }); setComparisonSensorId(sensorId); },
      placeRoi: (configuration = "SPHERE") => setPlacingRoi({ ...(typeof configuration === "string" ? { geometryType:configuration } : configuration), placementId: crypto.randomUUID(), equipmentId: viewKey }),
      placeHeatmap: (sensorId, onPick) => setPlacingRoi({ sensorId, onPick, equipmentId: viewKey }),
      openVirtualCamera: (id) => setActiveVirtualCameraId(id) };
    workspaceViewControllerRef.current = controller;
    return () => { if (workspaceViewControllerRef.current === controller) workspaceViewControllerRef.current = null; };
  }, [workspaceViewControllerRef, viewKey, onAddEquipment]);
  if (!equipment) return <section className={`${styles.workspace} ${styles.emptyWorkspace}`} aria-label="설비 상세 시작 화면">{equipmentPicker ?? <p role="status">설비 기본 정보를 준비하는 중입니다…</p>}</section>;

  return (
    <section className={`${styles.workspace} ${singleEquipment ? styles.singleEquipment : ""}`} aria-label="설비 상세 작업 화면">
      <nav className={styles.setupProgress} data-camera-safe-ui aria-label="설비 설정 진행 순서">
        <div>{setupSteps.map(({ id, label }, index) => <button type="button" key={id} disabled={singleEquipment && equipment.metadata?.initialModelPending && id !== "BASIC" && setup.steps.BASIC !== "DONE"} aria-current={setup.currentStep === id ? "step" : undefined} onClick={() => onSetupStepChange?.(updateEquipmentSetup(equipment, id, undefined, assetBindings))}><span>{index + 1}. {label}</span><small>{setup.steps[id] === "DONE" ? "완료" : setup.steps[id] === "SKIPPED" ? "건너뜀" : setup.currentStep === id ? "진행 중" : "미완료"}</small></button>)}</div>
      </nav>
      {listOpen && <aside className={styles.equipmentList} data-camera-safe-ui="left" aria-label="월드 전체 설비 목록">
        <header><strong>전체 설비 {equipmentList.length}개</strong><button type="button" aria-label="설비 목록 닫기" onClick={onCloseList}>닫기</button></header>
        <input aria-label="상세 설정 설비 검색" placeholder="설비명·위치 검색" value={query} onChange={(event) => setQuery(event.target.value)} />
        <select aria-label="설비 위치 필터" value={locationFilter} onChange={(event) => setLocationFilter(event.target.value)}><option value="">모든 위치</option>{[...new Set(equipmentList.map((item) => item.locationLabel))].map((location) => <option key={location}>{location}</option>)}</select>
        <div className={styles.equipmentNavigation}><button type="button" disabled={selectedIndex <= 0} onClick={() => selectEquipment(equipmentList[selectedIndex - 1].id)}>이전</button><span>{selectedIndex + 1} / {equipmentList.length}</span><button type="button" disabled={selectedIndex >= equipmentList.length - 1} onClick={() => selectEquipment(equipmentList[selectedIndex + 1].id)}>다음</button></div>
        <div className={styles.equipmentItems}>{filteredEquipment.map((item) => {
          const assets = assetBindings.filter((binding) => binding.equipmentId === item.id).length;
          const sensors = sensorBindings.filter((binding) => binding.equipmentIds?.includes(item.id)).length;
          const points = observationPoints.filter((point) => point.equipmentId === item.id).length;
          const progress = getEquipmentSetup(item, assetBindings);
          return <button key={item.id} type="button" aria-current={item.id === equipment.id ? "true" : undefined} onClick={() => selectEquipment(item.id)}><strong>{item.name}</strong><small>{item.locationLabel}</small><span>완료 {progress.completed}/{getEquipmentSetupSteps(item, assetBindings).length} · 건너뜀 {progress.skipped}</span><span>자산 {assets} · 센서 {sensors} · 관심 영역 {points}</span></button>;
        })}{!filteredEquipment.length && <p>검색 결과가 없습니다.</p>}</div>
      </aside>}
      <div className={styles.viewer} aria-label="실제 설비 3D 뷰어">
        {!worldView && <p className={`${styles.modelPending} ${setup.currentStep === "BASIC" ? styles.modelPendingSingleLine : ""}`} role="status">{setup.currentStep === "BASIC"
          ? "오른쪽에서 설비 기본 정보를 입력해 주세요."
          : equipment.metadata?.initialModelPending ? "2단계에서 관측 방식을 선택해 주세요."
            : modelMode === "SCAN" ? "2단계에서 스캔 파일을 등록해 주세요."
              : "2단계에서 외관 도형을 선택해 주세요."}</p>}
        {initialViewFraming && <div className={styles.initialViewToolbar} data-camera-safe-ui role="group" aria-label="최초 관제 화면 지정">
          <span>뷰어에서 보일 시작 화면을 맞추세요</span>
          <button type="button" className={styles.initialViewConfirm} onClick={onConfirmInitialView}>이 화면으로 확정</button>
          <button type="button" onClick={onCancelInitialView}>취소</button>
        </div>}
        {worldView && <DeferredEditorWorld>{cloneElement(worldView, { cameraMemory, cameraResetVersion, cameraScope: "DETAIL", cameraController, onAlignmentChange,
          ...(viewMode === "ALL" ? { equipment: null, equipmentList } : {}), editorStage: setup.currentStep,
          sensorViewId: sensorStep && selectedSensor?.placementMode !== "IMAGE_ONLY" && comparisonSensorId === selectedSensor?.id ? comparisonSensorId : null,
          pointOptions: { ...pointOptions,
            editing: setup.currentStep === "POINT" || Boolean(sensorStep && placingRoi?.onPick && placingRoi.sensorId === selectedSensor?.id && placingRoi.equipmentId === equipment.id),
            placing: Boolean(placingRoi && placingRoi.equipmentId === equipment.id && (placingRoi.onPick ? sensorStep && placingRoi.sensorId === selectedSensor?.id : setup.currentStep === "POINT")),
            textureKind: placingRoi?.textureKind,
            placementId: placingRoi?.placementId,
            placementLabel: placingRoi?.onPick ? "모델 표면을 클릭해 히트맵 샘플 위치를 지정하세요. 실측 데이터가 아닙니다." : placingRoi?.textureKind ? `${placingRoi.textureKind === "VISION" ? "비전" : "열화상"} 텍스처 위를 클릭하세요. 원본 카메라가 자동 연결됩니다.` : undefined,
            onAdd: (id, position, normal, imageBinding, thermalBinding) => {
              if (placingRoi?.onPick) return placingRoi.onPick(position, normal);
              const changes = { geometryType: placingRoi?.geometryType, measurements: bindObservationMeasurements(placingRoi?.measurements, { imageBinding, thermalBinding }), targetNormal: normal,
                imageBinding: imageBinding ?? null, imageAnalysis: null, thermalBinding: thermalBinding ?? null };
              if (placingRoi?.pointId) { pointOptions?.onChange?.(placingRoi.pointId, { ...changes, localPosition: position }); return placingRoi.pointId; }
              return pointOptions?.onAdd?.(id, position, changes);
            },
            onPlaced: () => setPlacingRoi(false) },
        })}</DeferredEditorWorld>}
        {activeVirtualCameraId && <VirtualCameraViewport equipment={equipment} cameras={viewerPreset?.virtualCameras?.[equipment.id] ?? []}
          cameraController={cameraController} activeId={activeVirtualCameraId} onActiveChange={setActiveVirtualCameraId}
          editor={setup.currentStep === "POINT"} sensors={sensorBindings.filter((sensor) => sensor.equipmentIds?.includes(equipment.id))}
          points={observationPoints.filter((point) => point.equipmentId === equipment.id)}
          selectedRoiId={selectedCameraPoint?.id} onRoiSelect={pointOptions?.onSelect}
          roiDetails={selectedCameraPoint && <>
            <ObservationRoiFields equipment={equipment} selectedPoint={selectedCameraPoint}
            sensors={sensorBindings.filter((sensor) => sensor.equipmentIds?.includes(equipment.id))}
            virtualCameraOnly compact onChange={updateCameraPoint} />
            {hasGeneralTemperatureRule(selectedCameraPoint) && <>
              <small>규칙과 매핑은 프로젝트 저장 시 반영됩니다.</small>
              <p role="status">{hasConfiguredThermalMask(selectedCameraPoint.thermalBinding)
                ? "열화상 픽셀 영역 확인" : mappingNotice?.id === selectedCameraPoint.id ? mappingNotice.message
                  : hasThermalMask(selectedCameraPoint.thermalBinding) ? "열화상 픽셀 영역 확인 · 카메라 촬영 설정 확인 대기" : "열화상 영역 매핑 필요"}</p>
              {!hasConfiguredThermalMask(selectedCameraPoint.thermalBinding) && <button type="button"
                onClick={() => updateCameraPoint(selectedCameraPoint.id, {})}>열화상 매핑 다시 시도</button>}
            </>}
          </>}
          onAdd={(position, changes) => { const id = pointOptions?.onAdd?.(equipment.id, position, { ...changes, name: "새 관심 영역" }); if (id) pointOptions?.onSelect?.(id); return id; }} />}
      </div>
      {sensorStep && selectedSensor?.equipmentIds?.includes(equipment.id) && <SensorFramePreview key={`${selectedSensor.id}:${selectedSensor.serverSensorId}`} sensor={selectedSensor} sensorView={comparisonSensorId === selectedSensor.id} onSensorViewChange={(active) => { setViewChoice({ key: viewKey, mode: "SENSORS" }); setComparisonSensorId(active ? selectedSensor.id : null); }} />}
      {equipmentPicker}
    </section>
  );
}
