import EquipmentEnclosureFields from "./EquipmentEnclosureFields";
import EquipmentFaceTextures from "./EquipmentFaceTextures.jsx";
import FloorWorkspaceCatalog from "./FloorWorkspaceCatalog";
import { useState } from "react";
import EquipmentEnvironmentFields from "./EquipmentEnvironmentFields";
import NumericField from "./NumericField";
import EquipmentCoordinateFrameFields from "./EquipmentCoordinateFrameFields";
import EquipmentAssetFilesPanel, { EquipmentAssetFilesDetails } from "./EquipmentAssetFilesPanel.jsx";
import { fileExtension, SCAN_ACCEPT, SCAN_MODEL_EXTENSIONS } from "../model/equipmentAssetFiles.js";
import { DEFAULT_SCAN_APPEARANCE, normalizeScanAppearance } from "../model/scanAppearance.js";
import { getEquipmentModelMode, invalidateEquipmentModelSetup } from "../model/equipmentSetup.js";
import { DEFAULT_SCAN_LIGHTING, normalizeScanLighting } from "../model/viewerPreset";
import { getEnclosure, getEnclosureDoorEntries, getEnclosureInteriorScanEntries, getEnclosureScanSlot } from "../model/equipmentEnclosure.js";
import { scanBindingForSlot, scanSlotKey } from "../model/equipmentScanBindings.js";
import { UNIFIED_EQUIPMENT_TEMPLATE_MAP } from "../constants/unifiedEquipmentCatalog.js";
import { createTemplateInstanceDefaults } from "../utils/templateParameters.js";
import styles from "./MonitoringSettingsPanel.module.css";

export default function EquipmentModelSetupPanel({ phase = "ASSET", equipment, binding, bindings = [], onUpdateEquipment, onUpdateAsset, onRemoveAsset, onUploadAssetFiles, onTexturePendingChange, viewerPreset, onViewerPresetChange, onEquipmentRepresentationChange, cameraController, onCoordinateFramePendingChange }) {
  const [notice, setNotice] = useState("");
  const [selectedBindingId, setSelectedBindingId] = useState(null);
  const [uploadingSlot, setUploadingSlot] = useState("");
  const [pendingFiles, setPendingFiles] = useState(null);
  const scans = bindings.filter((item) => ["OBJ", "PLY", "GLTF", "GLB"].includes(item.assetType));
  const mode = getEquipmentModelMode(equipment, scans);
  const wholeScan = scans.filter((item) => !item.scanSlot).at(-1);
  const initialModelPending = equipment.metadata?.initialModelPending === true;
  const showExterior = phase === "ASSET" && !initialModelPending && mode !== "SCAN";
  const showScanSettings = !initialModelPending && (phase === "SCAN" || mode === "SCAN");
  const activeBinding = scans.find((item) => item.id === selectedBindingId) ?? binding;
  const alignment = activeBinding?.alignmentTransform;
  const scanAppearance = normalizeScanAppearance(activeBinding?.scanAppearance);
  const activeSlot = activeBinding?.scanSlot ? getEnclosureScanSlot(equipment, activeBinding.scanSlot.index, activeBinding.scanSlot.side, activeBinding.scanSlot.kind) : null;
  const defaultDimensions = activeSlot?.dimensions ?? equipment.dimensions;
  const cabinet = getEnclosure(equipment);
  const selectedExteriorId = equipment.metadata?.exteriorSelected === false ? null : cabinet.enabled && UNIFIED_EQUIPMENT_TEMPLATE_MAP[equipment.shapeTemplateId]?.floorCategory !== "CABINET"
    ? "CABINET_SINGLE" : !cabinet.enabled && equipment.shapeTemplateId === "CABINET_SINGLE" ? null : equipment.shapeTemplateId;
  const spaces = cabinet.enabled && (mode === "BOTH" || scans.some((item) => item.scanSlot)) ? getEnclosureInteriorScanEntries(equipment) : [];
  const interiorScansOnly = mode === "BOTH" && spaces.length > 0;
  const legacySlots = getEnclosureDoorEntries(equipment).filter((door) => scanBindingForSlot(scans, equipment.id, door))
    .map((door) => ({ ...door, label: `기존 · ${door.label}` }));
  const scanSlots = [...(!interiorScansOnly || wholeScan ? [{ side: null, index: null, id: "WHOLE", label: "설비 전체" }] : []), ...spaces, ...legacySlots];
  const activeSlotLabel = activeBinding?.scanSlot
    ? scanSlots.find((slot) => scanSlotKey(slot) === scanSlotKey(activeBinding.scanSlot))?.label
      ?? `${activeBinding.scanSlot.side === "REAR" ? "뒤" : "앞"} · ${activeBinding.scanSlot.index + 1}번 공간`
    : "설비 전체";
  const lighting = normalizeScanLighting(viewerPreset?.lighting);
  function composition(value) {
    for (const item of scans) onUpdateAsset(item.id, { displayMode: value === "SHAPE" ? "PROXY" : value === "BOTH" ? "COMPARE" : "ACTUAL", includeProxy: value === "BOTH" });
    onUpdateEquipment({ metadata: { modelComposition: value, initialModelPending: false,
      detailSetup: invalidateEquipmentModelSetup(equipment, { scan: true }) } });
    onEquipmentRepresentationChange(equipment.id, value === "SHAPE" ? "SIMPLIFIED" : "DETAILED");
  }
  function align(changes) { if (activeBinding) onUpdateAsset(activeBinding.id, { alignmentTransform: changes }); }
  async function connectFiles(files, scanSlot, existingBinding, primaryFilePath) {
    const key = scanSlotKey(scanSlot);
    setUploadingSlot(key); setNotice("");
    try {
      const result = await onUploadAssetFiles?.(equipment.id, files, { preserveExterior: mode === "BOTH", scanSlot, bindingId: existingBinding?.id, primaryFilePath });
      const id = typeof result === "string" ? result : result?.id;
      if (id) setSelectedBindingId(id);
      setNotice(result?.message || (id ? "스캔을 연결했습니다. 아래에서 크기와 위치를 확인하세요." : "파일을 등록하지 못했습니다."));
    } catch (error) {
      setNotice(error.message || "파일을 등록하지 못했습니다.");
    } finally { setUploadingSlot(""); }
  }
  function uploadScan(event, scanSlot, existingBinding) {
    const files = [...(event.target.files ?? [])]; event.target.value = "";
    if (!files.length) return;
    const models = files.filter((file) => SCAN_MODEL_EXTENSIONS.has(fileExtension(file.name)));
    if (models.length > 1) {
      setPendingFiles({ files, scanSlot, existingBinding, primaryFilePath: models[0].webkitRelativePath || models[0].name });
      return;
    }
    void connectFiles(files, scanSlot, existingBinding);
  }
  function cameraAction(action, value) {
    const controller = cameraController?.current;
    if (!controller || controller.equipmentId !== equipment.id) { setNotice("모델 로딩을 완료한 뒤 설정하세요."); return; }
    if (!controller.ready()) { setNotice(activeBinding ? "스캔 모델 표시를 선택하고 로딩이 완료된 뒤 설정하세요." : "모델 로딩을 완료한 뒤 설정하세요."); return; }
    controller[action]?.(value);
    setNotice("");
  }
  return <>

    <section className={styles.modelSetupGroup} aria-labelledby="model-shape-settings-title">
    <h3 id="model-shape-settings-title">{phase === "ASSET" ? "모델 구성" : "스캔 파일·정합"}</h3>
    {phase === "ASSET" && <label className={styles.field} data-setup-field={initialModelPending ? "model-size" : undefined}>
      <span>표시할 모델</span>
      <select value={initialModelPending ? "" : mode} onChange={(event) => composition(event.target.value)}>
        {initialModelPending && <option value="" disabled>모델 구성 선택</option>}
        <option value="SCAN">스캔</option>
        <option value="SHAPE">외관 도형</option>
        <option value="BOTH">스캔 + 외관 도형</option>
      </select>
    </label>}
    {showExterior && <section className={styles.modelCatalog} data-setup-field="exterior-catalog" aria-labelledby="exterior-catalog-title">
      <h4 id="exterior-catalog-title">외관 도형 선택 · {selectedExteriorId === "CABINET_SINGLE" ? "캐비닛" : selectedExteriorId ? UNIFIED_EQUIPMENT_TEMPLATE_MAP[selectedExteriorId]?.nameKo ?? "선택 필요" : "선택 필요"}</h4>
      <FloorWorkspaceCatalog mode="EQUIPMENT" equipmentOnly selectionMode showFloorControls={false}
        featuredEquipmentTemplates={[{ id: "CABINET_SINGLE", nameKo: "캐비닛 · 문 설정", catalogDetail: "벽과 문을 구성할 수 있는 외관" }]}
        activeEquipmentTemplateId={selectedExteriorId}
        onSelectEquipmentTemplate={(templateId) => {
          const template = UNIFIED_EQUIPMENT_TEMPLATE_MAP[templateId];
          if (!template) return;
          const defaults = createTemplateInstanceDefaults(template);
          onUpdateEquipment({ ...defaults, shapeTemplateId: template.id, sourceTemplateId: template.id,
            metadata: { exteriorSelected: true, detailSetup: invalidateEquipmentModelSetup(equipment, { scan: mode === "BOTH" }) },
            enclosure: defaults.enclosure
              ? { ...(cabinet.enabled ? equipment.enclosure : {}), ...defaults.enclosure }
              : { ...equipment.enclosure, enabled: false } });
        }} />
    </section>}
    {showExterior && selectedExteriorId && <>
      {cabinet.enabled && <EquipmentEnclosureFields equipment={equipment} mode={mode} onUpdateEquipment={onUpdateEquipment} />}
      <EquipmentFaceTextures key={equipment.id} equipment={equipment} onUpdateEquipment={onUpdateEquipment} onPendingChange={onTexturePendingChange} />
    </>}
    {showScanSettings && <>
    <p className={styles.help}>파일 연결 → 방향·크기 → 설치 위치 → 기준좌표 순서로 확인하세요.</p>
    <fieldset className={styles.settingsGroup} data-setup-field="model-files"><legend>설비 스캔 파일</legend>
      <p className={styles.help}>{spaces.length ? "필요한 내부 공간에만 스캔 파일을 등록하세요. 스캔이 없는 공간은 비워둘 수 있습니다." : mode === "BOTH" ? "스캔 파일은 필요한 경우 등록하세요. 파일 없이 외관 도형만으로도 진행할 수 있습니다." : "설비 전체를 보여줄 OBJ, PLY 또는 GLB 스캔 파일을 등록하세요."}</p>
      <p className={styles.help}>모델만 등록하거나 MTL·PNG·JPG·WebP를 함께 선택할 수 있습니다. 관련 파일은 아래 ‘모델·재질·텍스처 파일’에서 나중에 추가할 수 있습니다.</p>
      {legacySlots.length > 0 && <p className={styles.help}>기존 문 기준 스캔은 유지됩니다. 공간별 스캔을 등록하면 공간별 연결이 우선 적용됩니다.</p>}
      <div className={styles.scanSlotList}>{scanSlots.map((space) => {
        const slot = space.side ? getEnclosureScanSlot(equipment, space.index, space.side, space.kind) : null;
        const item = space.side ? scanBindingForSlot(scans, equipment.id, space) : wholeScan;
        const key = space.side ? scanSlotKey(space) : "WHOLE";
        const selected = Boolean(item && activeBinding?.id === item.id);
        return <div className={styles.scanSlotItem} key={space.id} data-selected={selected || undefined} data-setup-field={`scan-slot-${key}`} role="group" aria-label={`${space.label} 스캔`}>
          <div className={styles.scanSlotHeader}><strong>{space.label}</strong><span title={item?.name ?? "연결된 파일 없음"}>{item?.name ?? "파일 없음"}</span></div>
          {space.side && !slot && <p className={styles.help} role="alert">칸막이에 비해 공간이 좁습니다. 외관 크기나 내부 칸 수를 조정하세요.</p>}
          <div className={styles.scanSlotActions}>{item && <button type="button" aria-pressed={selected} onClick={() => setSelectedBindingId(item.id)}>{selected ? "편집 중" : "편집"}</button>}
            {(!interiorScansOnly || space.kind === "INTERIOR") && <label className={styles.uploadButton}>{uploadingSlot === key ? "등록 중…" : item ? "교체" : "스캔 등록"}
              <input type="file" multiple accept={SCAN_ACCEPT} disabled={Boolean(uploadingSlot) || Boolean(pendingFiles) || Boolean(space.side && !slot)} onChange={(event) => uploadScan(event, space.side ? { side: space.side, index: space.index, ...(space.kind ? { kind: space.kind } : {}) } : null, item)} />
            </label>}
            {item && <button type="button" onClick={() => { onRemoveAsset?.(item.id); if (selectedBindingId === item.id) setSelectedBindingId(null); }}>해제</button>}</div>
        </div>;
      })}</div>
      {pendingFiles && <div className={styles.settingsGroup} role="group" aria-label="등록할 모델 선택">
        <label className={styles.field}><span>이 공간에 표시할 모델</span><select aria-label="이 공간에 표시할 모델" value={pendingFiles.primaryFilePath} onChange={(event) => setPendingFiles((current) => ({ ...current, primaryFilePath: event.target.value }))}>
          {pendingFiles.files.filter((file) => SCAN_MODEL_EXTENSIONS.has(fileExtension(file.name))).map((file) => <option key={file.webkitRelativePath || file.name} value={file.webkitRelativePath || file.name}>{file.name}</option>)}
        </select></label>
        <p className={styles.help}>선택한 모델과 함께 선택한 재질·이미지를 등록합니다. 다른 모델은 별도 공간에 등록하세요.</p>
        <div className={styles.actionRow}><button type="button" onClick={() => { const pending = pendingFiles; setPendingFiles(null); void connectFiles(pending.files, pending.scanSlot, pending.existingBinding, pending.primaryFilePath); }}>등록</button><button type="button" onClick={() => setPendingFiles(null)}>취소</button></div>
      </div>}
      {notice && <p className={styles.help} role="status">{notice}</p>}
      {scans.filter((item) => item.scanSlot && !getEnclosureScanSlot(equipment, item.scanSlot.index, item.scanSlot.side, item.scanSlot.kind)).map((item) =>
        <div className={styles.settingsGroup} key={item.id}><p role="alert">{item.name} · 연결한 공간이 현재 외관에 없습니다.</p><button type="button" onClick={() => { onRemoveAsset?.(item.id); if (selectedBindingId === item.id) setSelectedBindingId(null); }}>연결 해제</button></div>)}
    </fieldset>
    {activeBinding && <div className={styles.scanEditingContext} role="status">
      <span>조정 중</span><strong>{activeSlotLabel}</strong><small title={activeBinding.name}>{activeBinding.name}</small>
      {activeSlot && <small className={styles.scanEditingOrigin}>기준 (0, 0, 0) · 캐비넷 X {activeSlot.origin.x.toFixed(2)} / Y {activeSlot.origin.y.toFixed(2)} / Z {activeSlot.origin.z.toFixed(2)} m</small>}
    </div>}
    {activeBinding && <EquipmentAssetFilesDetails className={styles.scanAdvanced} summary="모델·재질·텍스처 파일">
      <EquipmentAssetFilesPanel key={activeBinding.id} binding={activeBinding} onUpdateAsset={onUpdateAsset} uploading={Boolean(uploadingSlot)} showUpload={false} />
    </EquipmentAssetFilesDetails>}
    <fieldset className={styles.settingsGroup}><legend>스캔 방향{activeBinding ? ` · ${activeSlotLabel}` : ""}</legend>
      <p className={styles.help}>설비가 똑바로 보이도록 방향을 맞추세요.</p>
      {alignment ? <>
        <h4 className={styles.subsectionTitle}>회전</h4>
        <div className={styles.axisGrid}>{["x", "y", "z"].map((axis) => <NumericField displayPrecision={2} key={axis} label={`${axis.toUpperCase()}축`} unit="°" step={1} value={alignment.rotation[axis] * 180 / Math.PI} onChange={(value) => align({ rotation: { [axis]: value * Math.PI / 180 } })} />)}</div>
        <div className={styles.actionRow}>{[["x", "앞뒤 기울이기"], ["y", "정면 돌리기"], ["z", "좌우 기울이기"]].map(([axis, label]) => <button key={axis} type="button" onClick={() => align({ rotation: { [axis]: alignment.rotation[axis] + Math.PI / 2 } })}>{label} 90°</button>)}<button type="button" onClick={() => align({ rotation: { x: 0, y: 0, z: 0 } })}>회전 초기화</button></div>
      </> : <p className={styles.help}>{mode === "BOTH" ? "스캔 파일 없이 진행할 수 있습니다." : "위에서 OBJ, PLY 또는 GLB 스캔 파일을 등록하세요."}</p>}
    </fieldset>
    <fieldset className={styles.settingsGroup} data-setup-field="model-size"><legend>실제 크기·배율 · 필수{activeBinding ? ` · ${activeSlotLabel}` : ""}</legend>
      {alignment && <>
        <label className={styles.field}><span>원본 파일의 좌표 단위</span><select value={alignment.unit} onChange={(event) => align({ unit: event.target.value })}><option value="MM">mm</option><option value="CM">cm</option><option value="M">m</option></select></label>
        <h4 className={styles.subsectionTitle}>스캔 파일의 실제 크기</h4>
        <div className={styles.axisGrid}>{[["width", "X축"], ["height", "Y축"], ["depth", "Z축"]].map(([key, label]) => <NumericField displayPrecision={2} key={key} label={label} unit="m" min={0.01} step={0.01} value={alignment.targetDimensions?.[key] ?? defaultDimensions[key]} onChange={(value) => { if (value > 0) align({ targetDimensions: { ...defaultDimensions, ...alignment.targetDimensions, [key]: value }, fitToProxy: true, fitDimension: "EXACT", scale: { x: 1, y: 1, z: 1 } }); }} />)}</div>
        <p className={styles.help}>회전하기 전 모델의 가로·높이·깊이를 입력하세요.</p>
        <label className={styles.field}><span>크기 적용 방식</span><select value={alignment.fitToProxy ? alignment.fitDimension ?? "CONTAIN" : "SOURCE"} onChange={(event) => align({ fitToProxy: event.target.value !== "SOURCE", fitDimension: event.target.value === "SOURCE" ? "CONTAIN" : event.target.value, scale: { x: 1, y: 1, z: 1 } })}><option value="EXACT">메시 각 축 치수 직접 적용</option><option value="HEIGHT">실측 높이에 맞춤 · 비율 유지</option><option value="WIDTH">실측 가로에 맞춤 · 비율 유지</option><option value="DEPTH">실측 깊이에 맞춤 · 비율 유지</option><option value="CONTAIN">입력한 크기 안에 맞춤 · 비율 유지</option><option value="SOURCE">원본 단위·배율 사용</option></select></label>
        <details className={styles.scanAdvanced}><summary>추가 배율 조정</summary><p className={styles.help}>실제 크기를 맞춘 뒤 미세 조정이 필요할 때 사용하세요.</p>
          <div className={styles.axisGrid}>{["x", "y", "z"].map((axis) => <NumericField displayPrecision={2} key={axis} label={`${axis.toUpperCase()}축`} min={0.01} step={0.01} value={alignment.scale[axis]} onChange={(value) => { if (value > 0) align({ scale: { [axis]: value } }); }} />)}</div>
          <div className={styles.actionRow}><button type="button" onClick={() => align({ scale: Object.fromEntries(Object.entries(alignment.scale).map(([axis, value]) => [axis, value * 1.1])) })}>10% 키우기</button><button type="button" onClick={() => align({ scale: Object.fromEntries(Object.entries(alignment.scale).map(([axis, value]) => [axis, value / 1.1])) })}>10% 줄이기</button></div>
          <button type="button" onClick={() => align({ scale: { x: 1, y: 1, z: 1 } })}>추가 배율 초기화</button>
        </details>
      </>}
      {mode === "SCAN" && <details><summary>기준 설비 도형 크기</summary><div className={styles.axisGrid}>{[["width", "X축"], ["height", "Y축"], ["depth", "Z축"]].map(([key, label]) => <NumericField displayPrecision={2} key={key} label={label} unit="m" min={0.01} step={0.01} value={equipment.dimensions[key]} onChange={(value) => { if (value > 0) onUpdateEquipment({ dimensions: { ...equipment.dimensions, [key]: value } }); }} />)}</div></details>}
    </fieldset>
    {alignment && <fieldset className={styles.settingsGroup} data-setup-field="model-alignment"><legend>설치 위치·정합 확인 · {activeSlotLabel}</legend>
      <h4 className={styles.subsectionTitle}>위치</h4>
      <p className={styles.help}>위치 조정이 필요하지 않으면 기본값 (0, 0, 0)으로 진행하세요.</p>
      {activeSlot && <p className={styles.help}>이 공간의 왼쪽·바닥·정면 모서리가 (0, 0, 0)입니다. X는 오른쪽, Y는 위쪽, Z 음수는 공간 안쪽입니다. 아래 위치는 이 기준점에서 스캔이 떨어진 거리입니다.</p>}
      <div className={styles.axisGrid}>{["x", "y", "z"].map((axis) => <NumericField displayPrecision={2} key={axis} label={`${axis.toUpperCase()}축`} unit="m" step={0.01} value={alignment.position[axis]} onChange={(value) => align({ position: { [axis]: value } })} />)}</div>
      {!activeSlot && <div className={styles.checkGrid}>{[["autoCentered", "원본 중심 정렬"], ["floorAligned", "원본 바닥 정렬"]].map(([key, label]) => <label className={styles.check} key={key}><input type="checkbox" checked={alignment[key]} onChange={(event) => align({ [key]: event.target.checked })} />{label}</label>)}</div>}
        {!activeBinding?.scanSlot && <button type="button" onClick={() => cameraAction("floor")}>현재 방향으로 바닥에 놓기</button>}
    </fieldset>}
    </>}
    {!initialModelPending && (showScanSettings || mode === "SHAPE") && <EquipmentCoordinateFrameFields key={`${equipment.id}:${equipment.metadata?.coordinateFrame?.version ?? 0}`} equipment={equipment} binding={binding} cameraController={cameraController} onUpdateEquipment={onUpdateEquipment} onPendingChange={onCoordinateFramePendingChange} />}
    {showScanSettings && activeBinding && <fieldset className={styles.settingsGroup}><legend>스캔 화면 보정</legend>
      <p className={styles.help}>선택한 스캔에만 적용됩니다. 어두우면 밝기와 어두운 부분 보정을 높여보세요.</p>
      {[["brightness", "밝기", 25, 300], ["shadowLift", "어두운 부분 보정", 0, 100], ["contrast", "대비", 0, 200], ["saturation", "채도", 0, 200]].map(([key, label, min, max]) =>
        <label className={styles.field} key={key}><span>{label} · {Math.round(scanAppearance[key] * 100)}%</span>
          <input type="range" aria-label={`스캔 ${label}`} min={min} max={max} step="1" value={Math.round(scanAppearance[key] * 100)} disabled={Boolean(uploadingSlot)} onChange={(event) => onUpdateAsset(activeBinding.id, { scanAppearance: { ...scanAppearance, [key]: Number(event.target.value) / 100 } })} />
        </label>)}
      <button type="button" disabled={Boolean(uploadingSlot)} onClick={() => onUpdateAsset(activeBinding.id, { scanAppearance: { ...DEFAULT_SCAN_APPEARANCE } })}>화면 보정 초기화</button>
      <p className={styles.help}>원본 색상·텍스처와 정합 위치는 유지됩니다. 저장하면 뷰어에도 같은 보정이 적용됩니다.</p>
    </fieldset>}
    </section>

    {phase === "ASSET" && !initialModelPending && <details className={`${styles.modelSetupGroup} ${styles.optionalModelSettings}`}>
    <summary>관제 화면 표시·배경 설정</summary>
    <fieldset className={styles.settingsGroup}><legend>모델 표시</legend>
      <p className={styles.help}>관제 화면의 기본 표시와 설비별 표시를 선택하세요.</p>
      <label className={styles.field}><span>고객 뷰어 공통 기본 표시</span><select value={viewerPreset?.equipmentRepresentation?.globalMode ?? "AUTO"} onChange={(event) => onViewerPresetChange({ equipmentRepresentation: { globalMode: event.target.value } })}><option value="SIMPLIFIED">기준 도형</option><option value="REALISTIC">스캔 모델</option><option value="AUTO">선택·거리별 자동</option><option value="CUSTOM">설비별 지정 우선</option></select></label>
      <label className={styles.field}><span>고객에게 보여줄 현재 설비 모델</span><select value={viewerPreset?.equipmentRepresentation?.overrides?.[equipment.id] ?? "AUTO"} onChange={(event) => onEquipmentRepresentationChange(equipment.id, event.target.value)}><option value="AUTO">공통 기본 표시 따름</option><option value="DETAILED">스캔 모델</option><option value="SIMPLIFIED">기준 도형</option><option value="DISTANCE">거리별 자동 전환</option></select></label>
      <p className={styles.help}>설비별 선택이 공통 설정보다 우선합니다. 자동 전환 시 가까이에서 스캔 모델이 보입니다.</p>
      <NumericField displayPrecision={2} label="자동 상세 전환 거리 · 공통" unit="m" min={1} value={viewerPreset?.equipmentRepresentation?.autoDetailDistance ?? 12} onChange={(value) => onViewerPresetChange({ equipmentRepresentation: { autoDetailDistance: Math.max(1, value) } })} />
    </fieldset>
    <fieldset className={styles.settingsGroup}><legend>조명</legend>
      <p className={styles.help}>모든 설비의 밝기를 함께 조절합니다. 점군 모델의 색상은 유지됩니다.</p>
      {[["ambient", "주변광"], ["key", "주 조명"], ["fill", "그림자 보정광"]].map(([key, label]) => <label className={styles.field} key={key}><span>{label} · {lighting[key].toFixed(2)}</span><input type="range" min="0" max="6" step="0.1" value={lighting[key]} onChange={(event) => onViewerPresetChange({ lighting: { ...lighting, [key]: Number(event.target.value) } })} /></label>)}
      <button type="button" onClick={() => onViewerPresetChange({ lighting: { ...DEFAULT_SCAN_LIGHTING } })}>조명 기본값</button>
    </fieldset>
    <EquipmentEnvironmentFields equipmentId={equipment.id} viewerPreset={viewerPreset} onChange={onViewerPresetChange} />
    </details>}

  </>;
}
