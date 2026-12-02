import { ENCLOSURE_WALLS, getEnclosure, getEnclosureBodyAppearance, getEnclosureDoor, getEnclosureDoorLabel, getEnclosureScanSlot, resizeEnclosureDoor } from "../model/equipmentEnclosure";
import { EQUIPMENT_MATERIAL_PRESET_IDS } from "../constants/materialPresets";
import MaterialAppearanceEditor from "./MaterialAppearanceEditor";
import NumericField from "./NumericField";
import { getEquipmentModelMode, invalidateEquipmentModelSetup } from "../model/equipmentSetup.js";
import styles from "./MonitoringSettingsPanel.module.css";


function DoorSetFields({ equipment, side, onChange, onSizeChange }) {
  const enclosure = getEnclosure(equipment), c = side === "REAR" ? enclosure.rear : enclosure;
  const stacked = c.doorLayout === "STACKED";
  function doorChange(index, changes) {
    const source = side === "REAR" ? equipment.enclosure?.rear : equipment.enclosure;
    // Save only chosen settings so automatic hinges still follow the door layout.
    onChange({ doors: c.doors.map((_, i) => ({ ...source?.doors?.[i], ...(i === index ? changes : {}) })) });
  }
  return <fieldset className={styles.settingsGroup}><legend>{side === "REAR" ? "뒷면 문" : "앞면 문"}</legend>
    <label className={styles.field}><span>문 수</span><select value={c.doorCount} onChange={(event) => { const doorCount = Number(event.target.value); onChange({ doorCount, doorRatios: null, ...(doorCount > 1 && c.doorCount <= 1 ? { doorLayout: "STACKED", stackOrder: "BOTTOM_UP" } : {}) }); }}>{Array.from({ length: 6 }, (_, count) => <option value={count} key={count}>{count === 0 ? "문 없음" : `${count}개`}</option>)}</select></label>
    {c.doorCount > 1 && <><label className={styles.field}><span>문 배치</span><select value={c.doorLayout} onChange={(event) => onChange({ doorLayout: event.target.value, doorRatios: null, stackOrder: event.target.value === "STACKED" ? "BOTTOM_UP" : c.stackOrder })}><option value="SIDE_BY_SIDE">좌우로 배치</option><option value="STACKED">아래에서 위로 배치</option></select></label><p className={styles.help}>{stacked ? "층별 높이를 바꾸면 다른 층 높이는 유지되고 외관 전체 높이가 맞춰집니다." : "문 가로폭을 바꾸면 이웃한 문의 폭이 맞춰집니다."}</p></>}
    {c.doorCount > 1 && <>
      <label className={styles.field}><span>뷰어 문 제어</span><select value={c.doorControlMode} onChange={(event) => onChange({ doorControlMode: event.target.value })}><option value="INDIVIDUAL">개별 제어 · 기본</option><option value="GROUPED">면별 일괄 제어</option></select></label>
      <p className={styles.help}>{c.doorControlMode === "GROUPED" ? `뷰어의 ‘${side === "REAR" ? "뒷문" : "앞문"} 열기·닫기’ 버튼 하나로 이 면의 문을 모두 제어합니다.` : "뷰어에 문마다 열기·닫기 버튼을 표시합니다."}</p>
    </>}
    {c.doorCount > 0 && <>
      <label className={styles.field}><span>내부 공간</span><select value={c.interiorPartition?.layout ?? c.interiorLayout} onChange={(event) => {
        const layout = event.target.value;
        onChange(layout === "PARTITIONED" ? { interiorLayout: "PARTITIONED", interiorPartition: null }
          : { interiorPartition: { layout, count: layout === "SHARED" ? 1 : Math.max(2, c.interiorPartition?.count ?? c.doorCount) } });
      }}><option value="PARTITIONED">문 배치에 맞춤 · 기본</option><option value="SIDE_BY_SIDE">좌우 분할</option><option value="STACKED">상하 분할</option><option value="SHARED">한 공간 · 칸막이 없음</option></select></label>
      {c.interiorPartition && c.interiorPartition.layout !== "SHARED" && <label className={styles.field}><span>내부 칸 수</span><select value={c.interiorPartition.count} onChange={(event) => onChange({ interiorPartition: { ...c.interiorPartition, count: Number(event.target.value) } })}>{[2, 3, 4, 5].map((count) => <option key={count} value={count}>{count}칸</option>)}</select></label>}
      <p className={styles.help}>{c.interiorPartition ? `${c.interiorPartition.layout === "SHARED" ? "내부 칸막이를 없앱니다." : "문 배치와 별개로 내부를 같은 크기로 나눕니다."} 스캔은 각 내부 공간에 등록합니다.` : c.interiorLayout === "SHARED" ? "문만 좌우로 나뉘고, 스캔은 하나의 내부 공간에 등록합니다." : "문 배치와 크기에 맞춰 내부 칸막이를 구성하고, 각 공간에 스캔을 등록합니다."}</p>
    </>}
    {stacked && c.doorCount > 1 && <div className={styles.drawerHeightGrid} role="group" aria-label={`${side === "REAR" ? "뒷면" : "앞면"} 층별 높이`}>
      {c.doors.slice(0, c.doorCount).map((_, index) => <NumericField key={index} displayPrecision={1} label={`${getEnclosureDoorLabel(c, index)} ${c.interiorPartition ? "높이" : "내부 높이"}`} unit="cm" value={(c.interiorPartition ? getEnclosureDoor(equipment, index, side).height : getEnclosureScanSlot(equipment, index, side)?.dimensions.height ?? 0) * 100} min={1} step={.1} onChange={(value) => onSizeChange(side, index, value / 100)} />)}
    </div>}
    {c.doors.slice(0, c.doorCount).map((door, index) => <details className={styles.settingsGroup} key={index}><summary>{getEnclosureDoorLabel(c, index)} · {door.open ? "열림" : "닫힘"}</summary>
      {c.doorCount > 1 && !stacked && <NumericField displayPrecision={1} label="가로" unit="cm" value={getEnclosureDoor(equipment, index, side).width * 100} min={1} step={.1} onChange={(value) => onSizeChange(side, index, value / 100)} />}
      <label className={styles.field}><span>경첩 위치 · 해당 면을 바라본 기준</span><select value={door.hinge} onChange={(event) => doorChange(index, { hinge: event.target.value })}><option value="LEFT">왼쪽</option><option value="RIGHT">오른쪽</option><option value="TOP">위쪽</option><option value="BOTTOM">아래쪽</option></select></label>
      <label className={styles.field}><span>열리는 쪽</span><select value={door.swing} onChange={(event) => doorChange(index, { swing: event.target.value })}><option value="OUTWARD">캐비넷 바깥쪽</option><option value="INWARD">캐비넷 안쪽</option></select></label>
      <NumericField displayPrecision={2} label="열림 각도" unit="°" value={door.angle} min={0} step={1} onChange={(value) => doorChange(index, { angle: Math.min(180, Math.max(0, value)) })} />
      <div className={styles.actionRow}><button type="button" aria-pressed={!door.open} onClick={() => doorChange(index, { open: false })}>닫힘</button><button type="button" aria-pressed={door.open} onClick={() => doorChange(index, { open: true })}>열림</button></div>
      <label className={styles.check}><input type="checkbox" checked={door.hideWhenOpen} onChange={(event) => doorChange(index, { hideWhenOpen: event.target.checked })} />열었을 때 문 숨기기</label>
    </details>)}
  </fieldset>;
}

export default function EquipmentEnclosureFields({ equipment, bindings = [], onUpdateEquipment, onUpdateAsset, onEquipmentRepresentationChange }) {
  const c = getEnclosure(equipment);
  const mode = getEquipmentModelMode(equipment, bindings);
  const initialModelPending = equipment.metadata?.initialModelPending === true;
  function update(changes) { onUpdateEquipment({ enclosure: { ...equipment.enclosure, ...changes }, metadata: { detailSetup: invalidateEquipmentModelSetup(equipment, { scan: mode === "BOTH" }) } }); }
  function updateMaterial(changes) {
    const appearance = { ...getEnclosureBodyAppearance(equipment), color: c.color, opacity: c.opacity, ...changes };
    // Keep legacy enclosure overrides and the body material slot in sync.
    onUpdateEquipment({ appearance, appearanceSlots: { ...equipment.appearanceSlots, body: appearance },
      enclosure: { ...equipment.enclosure, color: appearance.color, opacity: appearance.opacity } });
  }
  function resizeDoor(side, index, value) {
    const changes = resizeEnclosureDoor(equipment, side, index, value);
    if (changes) update(changes);
  }
  function composition(value) {
    for (const item of bindings) onUpdateAsset(item.id, { displayMode: value === "SHAPE" ? "PROXY" : value === "BOTH" ? "COMPARE" : "ACTUAL", includeProxy: value === "BOTH" });
    onUpdateEquipment({ metadata: { modelComposition: value, initialModelPending: false,
      detailSetup: invalidateEquipmentModelSetup(equipment, { scan: true }) } });
    onEquipmentRepresentationChange(equipment.id, value === "SHAPE" ? "SIMPLIFIED" : "DETAILED");
  }
  return <fieldset className={styles.settingsGroup} data-setup-field="model-size">
    <legend>표시할 모델</legend>
    <label className={styles.field}><span>모델 구성</span><select value={initialModelPending ? "" : mode} onChange={(event) => composition(event.target.value)}>
      {initialModelPending && <option value="" disabled>관측 방식 선택</option>}
      <option value="SCAN">스캔</option><option value="SHAPE">외관 도형</option><option value="BOTH">스캔 + 외관 도형</option>
    </select></label>
    <p className={styles.help}>{initialModelPending ? "관측 방식을 먼저 선택한 뒤 설비 도형 또는 스캔 파일을 등록하세요." : mode === "BOTH" ? "외관 도형을 선택하고 필요한 경우 문을 설정한 뒤 다음 단계에서 스캔을 연결하세요." : mode === "SCAN" ? "이 단계에서 스캔 파일의 크기와 위치를 맞추세요." : "외관 도형을 선택하세요. 캐비닛을 선택하면 벽과 문을 설정할 수 있습니다."}</p>
    {!initialModelPending && ["BOTH", "SHAPE"].includes(mode) && c.enabled && <>
        <h4 className={styles.subsectionTitle}>캐비닛 구조와 크기</h4>
        <label className={styles.field}><span>캐비닛 구조</span><select value={c.bodyLayout} onChange={(event) => update({ bodyLayout: event.target.value,
          ...(event.target.value === "BACK_TO_BACK" && !c.rear.doorCount ? { rear: { ...equipment.enclosure?.rear, doorCount: 1 } } : {}) })}><option value="SINGLE">한 공간 · 앞뒤 연결</option><option value="BACK_TO_BACK">앞뒤 두 공간 · 가운데 칸막이</option></select></label>
        {c.bodyLayout === "BACK_TO_BACK" && <label className={styles.field}><span>앞쪽 공간 깊이 · {Math.round(c.frontDepthRatio * 100)}%</span><input type="range" min=".05" max=".95" step=".05" value={c.frontDepthRatio} onChange={(event) => update({ frontDepthRatio: Number(event.target.value) })} /></label>}
        <h4 className={styles.subsectionTitle}>외관 크기</h4>
        <div className={styles.axisGrid}>{[["width", "가로 X"], ["height", "높이 Y"], ["depth", "깊이 Z"]].map(([key, label]) => <NumericField displayPrecision={1} key={key} label={label} unit="cm" value={c[key] * 100} min={5} step={.1} onChange={(value) => update({ [key]: Math.max(.05, value / 100) })} />)}</div>
        <NumericField displayPrecision={2} label="판 두께" unit="cm" value={c.thickness * 100} min={.1} step={.1} onChange={(value) => update({ thickness: Math.max(.001, value / 100) })} />
        <div className={styles.checkGrid}>{Object.entries(ENCLOSURE_WALLS).filter(([id]) => !(id === "front" && c.doorCount) && !(id === "back" && c.rear.doorCount)).map(([id, label]) => <label className={styles.check} key={id}><input type="checkbox" checked={c.walls[id]} onChange={(event) => update({ walls: { ...c.walls, [id]: event.target.checked } })} />{label}</label>)}</div>
        <h4 className={styles.subsectionTitle}>문 구성</h4>
        <DoorSetFields equipment={equipment} side="FRONT" onChange={update} onSizeChange={resizeDoor} />
        <DoorSetFields equipment={equipment} side="REAR" onChange={(changes) => update({ rear: { ...equipment.enclosure?.rear, ...changes } })} onSizeChange={resizeDoor} />
        <h4 className={styles.subsectionTitle}>외관 재질</h4>
        <p className={styles.help}>캐비닛의 벽·문·내부 칸막이에 적용됩니다. 재질을 선택한 뒤 색상과 표면 질감을 조절하세요.</p>
        <MaterialAppearanceEditor compact showEdges presetIds={EQUIPMENT_MATERIAL_PRESET_IDS}
          appearance={{ ...getEnclosureBodyAppearance(equipment), color: c.color, opacity: c.opacity }} onChange={updateMaterial} />
        {(c.doorCount > 0 || c.rear.doorCount > 0) && <><label className={styles.check}><input type="checkbox" checked={c.interactive} onChange={(event) => update({ interactive: event.target.checked })} />화면에서 문 열기·닫기 허용</label><p className={styles.help}>설정한 상태로 시작합니다. 문을 숨겨도 센서는 열린 문을 따라갑니다.</p></>}
    </>}
  </fieldset>;
}
