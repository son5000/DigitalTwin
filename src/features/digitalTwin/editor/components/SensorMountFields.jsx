import * as THREE from "three";
import { getEnclosureDoorEntries, getEnclosureScanSlot, getSensorMountSurfaces, getSensorMountPose, sensorRotationTowardEquipment } from "../model/equipmentEnclosure";
import NumericField from "./NumericField";
import SensorPositionShortcuts from "./SensorPositionShortcuts";
import { sensorPlacementArea } from "../model/sensorPlacement.js";
import { getEquipmentCoordinateFrame, modelToReference, modelToScanSlot, referenceToModel, scanSlotToModel } from "../model/equipmentCoordinateFrame.js";
import { equipmentReferenceLabel, referencePositionToSensor, referenceSpaces, sensorReference, spaceReferenceLabel } from "../model/sensorReference.js";
import styles from "./MonitoringSettingsPanel.module.css";

export default function SensorMountFields({ equipment, sensor, onChange }) {
  const surfaces = getSensorMountSurfaces(equipment);
  const mount = sensor.surfaceMount;
  const slotMount = sensor.scanSlotMount;
  const slotOptions = [
    ...getEnclosureDoorEntries(equipment).map((door) => ({ label: door.label, slot: getEnclosureScanSlot(equipment, door.index, door.side) })),
    ...["FRONT", "REAR", "LEFT", "RIGHT", "TOP", "BOTTOM"].map((side) => {
      const slot = getEnclosureScanSlot(equipment, 0, side, "FACE");
      return { label: slot?.label, slot };
    }),
  ].filter(({ slot }) => slot);
  const activeSlot = slotMount ? getEnclosureScanSlot(equipment, slotMount.index, slotMount.side, slotMount.kind) : null;
  const slotPosition = slotMount?.position ?? { x: 0, y: 0, z: 0 };
  const pose = getSensorMountPose(sensor, equipment);
  const frame = getEquipmentCoordinateFrame(equipment);
  const spaces = referenceSpaces(equipment);
  const reference = sensorReference(sensor, equipment, spaces);
  const missing = reference.key !== "EQUIPMENT" && !reference.slot;
  const defaultIndex = spaces.findIndex((space) => space.id === reference.defaultKey);
  const defaultLabel = reference.defaultKey === "EQUIPMENT" ? equipmentReferenceLabel(equipment)
    : defaultIndex >= 0 ? spaceReferenceLabel(spaces[defaultIndex], defaultIndex) : "설치 공간 확인 필요";
  const useReference = Boolean(sensor.referenceKey || (!slotMount && reference.slot?.physicalKey));
  const position = useReference && reference.position ? reference.position
    : sensor.mountMode === "WORLD" && !mount ? sensor.position : modelToReference(pose?.position ?? sensor.position, frame);
  function update(changes) { onChange(sensor.id, changes); }
  const area = sensorPlacementArea(sensor, equipment, reference);
  const shortcuts = area ? <SensorPositionShortcuts area={area} onChange={update} />
    : reference.position && <p className={styles.help}>빠른 배치를 사용하려면 설치 위치와 겹치는 기준 공간을 선택하세요.</p>;
  function setPosition(axis, value) {
    const next = { ...position, [axis]: value };
    const point = useReference ? referencePositionToSensor(next, reference, sensor, equipment)
      : sensor.mountMode === "WORLD" ? next : referenceToModel(next, frame);
    if (!activeSlot) return update({ position: point });
    const local = modelToScanSlot(point, activeSlot);
    const { width, height, depth } = activeSlot.dimensions;
    local.x = THREE.MathUtils.clamp(local.x, 0, width);
    local.y = THREE.MathUtils.clamp(local.y, 0, height);
    local.z = THREE.MathUtils.clamp(local.z, -depth, 0);
    update({ position: scanSlotToModel(local, activeSlot), scanSlotMount: { ...slotMount, position: local } });
  }
  const coordinateFields = !missing && <div className={styles.rangeGrid}>{["x", "y", "z"].map((axis) =>
    <NumericField displayPrecision={2} key={axis} label={`${axis.toUpperCase()} 위치`} unit="m" step={.01}
      value={position?.[axis] ?? 0} onChange={(value) => setPosition(axis, value)} />)}</div>;
  function attach(id) {
    const surface = surfaces.find((item) => item.id === id);
    if (!surface) return;
    const surfaceMount = { equipmentId: equipment.id, surfaceId: id, u: surface.width / 2, v: surface.height / 2, offset: .025 };
    update({ mountMode: "EQUIPMENT", equipmentIds: [equipment.id, ...sensor.equipmentIds.filter((value) => value !== equipment.id)], scanSlotMount: null, surfaceMount,
      rotation: sensorRotationTowardEquipment(equipment, null, surfaceMount) });
  }
  function selectSlot(option) {
    if (!option) return;
    const { slot } = option;
    const previous = slotMount?.position;
    const local = { x: Math.max(0, Math.min(slot.dimensions.width, previous?.x ?? slot.dimensions.width / 2)),
      y: Math.max(0, Math.min(slot.dimensions.height, previous?.y ?? slot.dimensions.height / 2)),
      z: Math.max(-slot.dimensions.depth, Math.min(0, previous?.z ?? -Math.min(.05, slot.dimensions.depth / 2))) };
    update({ mountMode: "EQUIPMENT", equipmentIds: [equipment.id, ...sensor.equipmentIds.filter((value) => value !== equipment.id)], surfaceMount: null,
      scanSlotMount: { equipmentId: equipment.id, side: slot.side, index: slot.index, ...(slot.kind ? { kind: slot.kind } : {}), position: local }, position: scanSlotToModel(local, slot),
      rotation: sensorRotationTowardEquipment(equipment, scanSlotToModel(local, slot), null, slot) });
  }
  function updateSlot(axis, value) {
    if (!activeSlot) return;
    const limit = activeSlot.dimensions[{ x: "width", y: "height", z: "depth" }[axis]];
    const local = { ...slotPosition, [axis]: axis === "z" ? -Math.max(0, Math.min(limit, value / 100)) : Math.max(0, Math.min(limit, value / 100)) };
    update({ scanSlotMount: { ...slotMount, position: local }, position: scanSlotToModel(local, activeSlot) });
  }
  function detach(mode) {
    const position = pose?.position.clone() ?? new THREE.Vector3(sensor.position.x, sensor.position.y, sensor.position.z);
    const rotation = new THREE.Quaternion().setFromEuler(pose?.rotation ?? new THREE.Euler(sensor.rotation.x, sensor.rotation.y, sensor.rotation.z));
    const hostRotation = new THREE.Quaternion().setFromEuler(new THREE.Euler(equipment.rotation?.x ?? 0, equipment.rotation?.y ?? 0, equipment.rotation?.z ?? 0));
    const hostPosition = new THREE.Vector3(equipment.position?.x ?? 0, equipment.position?.y ?? 0, equipment.position?.z ?? 0);
    if (mode !== sensor.mountMode) {
      if (mode === "WORLD") { position.applyQuaternion(hostRotation).add(hostPosition); rotation.premultiply(hostRotation); }
      else { position.sub(hostPosition).applyQuaternion(hostRotation.clone().invert()); rotation.premultiply(hostRotation.clone().invert()); }
    }
    const euler = new THREE.Euler().setFromQuaternion(rotation, "XYZ");
    update({ surfaceMount: null, scanSlotMount: null, mountMode: mode, position: { x: position.x, y: position.y, z: position.z }, rotation: { x: euler.x, y: euler.y, z: euler.z } });
  }
  return <fieldset className={styles.settingsGroup} data-setup-field="sensor-mount"><legend>센서 부착 위치 · 필수</legend>
    <label className={styles.field}><span>기준 좌표</span>
      <select value={sensor.referenceKey || ""} onChange={(event) => update({ referenceKey: event.target.value || null })}>
        <option value="">기본 · {defaultLabel}</option>
        {missing && sensor.referenceKey && <option value={sensor.referenceKey} disabled>기준 좌표 다시 선택</option>}
        {(reference.defaultKey !== "EQUIPMENT" || sensor.ultrasonicArray || sensor.referenceKey === "EQUIPMENT" || sensor.mountMode === "WORLD") && <option value="EQUIPMENT">{equipmentReferenceLabel(equipment)}</option>}
        {spaces.map((space, index) => <option value={space.id} key={space.id}>{spaceReferenceLabel(space, index)}</option>)}
      </select>
    </label>
    {missing ? <p role="alert">선택한 공간이 없습니다. 기준 좌표를 다시 선택하세요.</p> : reference.position &&
      <output className={styles.arrayCoordinates} aria-label="기준점에서 센서 중심까지의 좌표">
        {["x", "y", "z"].map((axis) => <span key={axis}>{axis.toUpperCase()} {Number(reference.position[axis].toFixed(4))} m</span>)}
      </output>}
    {!frame && <p className={styles.help}>설비 기본점은 앞쪽 왼쪽 아래입니다. 2단계에서 설비 기준좌표를 적용하세요.</p>}
    <label className={styles.field}><span>설치 방식</span><select value={mount ? "SURFACE" : slotMount ? "SCAN_SLOT" : sensor.mountMode} onChange={(event) => event.target.value === "SURFACE" ? attach(surfaces[0]?.id) : event.target.value === "SCAN_SLOT" ? selectSlot(slotOptions[0]) : detach(event.target.value)}><option value="SURFACE" disabled={!surfaces.length}>외관 표면에 부착</option><option value="SCAN_SLOT" disabled={!slotOptions.length}>서랍·캐비넷 안쪽 · 실측 위치</option><option value="EQUIPMENT">설비 기준 좌표</option><option value="WORLD">외부 구조물 · 월드 좌표</option></select></label>
    {mount ? <>
      <label className={styles.field}><span>부착면</span><select value={mount.surfaceId} onChange={(event) => attach(event.target.value)}>{!pose && <option value={mount.surfaceId}>부착면을 다시 선택하세요</option>}{surfaces.map((surface) => <option value={surface.id} key={surface.id}>{surface.label}</option>)}</select></label>
      {pose ? <>
        {shortcuts}
        <p className={styles.help}>선택한 부착면을 정면에서 본 왼쪽 아래 기준입니다. 방향은 선택한 면을 기준으로 조절합니다.</p>
        <NumericField displayPrecision={1} label="왼쪽 끝에서 X" unit="cm" min={0} step={.1} value={mount.u * 100} onChange={(u) => update({ surfaceMount: { ...mount, u: Math.max(0, Math.min(pose.surface.width, u / 100)) } })} />
        <NumericField displayPrecision={1} label="아래쪽 끝에서 Y" unit="cm" min={0} step={.1} value={mount.v * 100} onChange={(v) => update({ surfaceMount: { ...mount, v: Math.max(0, Math.min(pose.surface.height, v / 100)) } })} />
        <NumericField label="표면에서 센서 중심까지" unit="mm" min={0} step={1} value={mount.offset * 1000} onChange={(value) => update({ surfaceMount: { ...mount, offset: Math.max(0, Math.min(2, value / 1000)) } })} />
        {!pose.surface.visible && <p className={styles.help}>문은 숨겨져 있습니다. 센서는 열린 문에 부착된 위치입니다.</p>}
        {pose.adjusted && <p role="alert">외관 크기가 바뀌어 센서가 가장자리로 이동했습니다. 부착 위치를 다시 확인하세요.</p>}
      </> : <p role="alert">외관이나 문 구성이 바뀌었습니다. 부착면을 다시 지정하세요.</p>}
    </> : slotMount ? <>
      <label className={styles.field}><span>설치 기준 · 서랍·캐비넷 면</span><select value={activeSlot?.id ?? ""} onChange={(event) => selectSlot(slotOptions.find(({ slot }) => slot.id === event.target.value))}>
        {!activeSlot && <option value="">설치 기준을 다시 선택하세요</option>}
        <optgroup label="문·서랍">{slotOptions.filter(({ slot }) => slot.kind !== "FACE").map(({ label, slot }) => <option key={slot.id} value={slot.id}>{label}</option>)}</optgroup>
        <optgroup label="캐비넷 면">{slotOptions.filter(({ slot }) => slot.kind === "FACE").map(({ label, slot }) => <option key={slot.id} value={slot.id}>{label}</option>)}</optgroup>
      </select></label>
      {activeSlot ? <>
        {shortcuts}
        {sensor.referenceKey && !pose?.adjusted ? <>
          <p className={styles.help}>선택한 기준점에서 센서 중심까지의 좌표입니다. 안쪽은 −Z입니다.</p>
          {coordinateFields}
        </> : <>
        <p className={styles.help}>{activeSlot.kind === "FACE" ? "선택한 면을 바깥에서 바라본 왼쪽 아래가 기준점입니다. X는 오른쪽, Y는 면의 위쪽, Z는 캐비넷 안쪽으로 잰 거리입니다. 윗면의 위쪽은 캐비넷 뒤쪽, 아랫면의 위쪽은 앞쪽입니다. 문 개폐와 관계없이 본체에 고정됩니다." : "선택한 서랍의 앞쪽 왼쪽 바닥이 이 공간의 (0, 0, 0)입니다. 그 기준에서 잰 거리를 입력하세요. 안쪽 깊이는 정면에서 안으로 들어가는 거리입니다."}</p>
        <p className={styles.help}>{activeSlot.kind === "FACE" ? "캐비넷 전체 기준 크기" : "서랍 내부 크기"} · 가로 {(activeSlot.dimensions.width * 100).toFixed(1)} cm · 높이 {(activeSlot.dimensions.height * 100).toFixed(1)} cm · 깊이 {(activeSlot.dimensions.depth * 100).toFixed(1)} cm</p>
        <div className={styles.rangeGrid}><NumericField displayPrecision={1} label="왼쪽에서 X" unit="cm" min={0} step={.1} value={slotPosition.x * 100} onChange={(value) => updateSlot("x", value)} /><NumericField displayPrecision={1} label={activeSlot.kind === "FACE" ? "면의 아래쪽에서 Y" : "바닥에서 Y"} unit="cm" min={0} step={.1} value={slotPosition.y * 100} onChange={(value) => updateSlot("y", value)} /><NumericField displayPrecision={1} label={activeSlot.kind === "FACE" ? "선택한 면에서 안쪽 Z" : "정면에서 안쪽 Z"} unit="cm" min={0} step={.1} value={-slotPosition.z * 100} onChange={(value) => updateSlot("z", value)} /></div>
        </>}
        {!pose && <p role="alert">저장된 설치 기준이 유효하지 않습니다. 기준 면과 실측 위치를 다시 선택하세요.</p>}
        {pose?.adjusted && <p role="alert">기준 공간 크기가 변경되어 설치 위치가 범위를 벗어났습니다. 실측 거리를 다시 입력하세요.</p>}
        <p className={styles.help}>현장 치수로 대략 배치합니다. 신호 위치를 검증한 뒤 센서 방향과 위치를 보정하세요.</p>
      </> : <p role="alert">연결된 설치 기준을 찾을 수 없습니다. 서랍 또는 캐비넷 면을 다시 선택하세요.</p>}
    </> : <>
      {shortcuts}
      <p className={styles.help}>{useReference ? "선택한 기준점에서 센서 중심까지의 좌표를 입력하세요." : sensor.mountMode === "WORLD" ? "월드 좌표로 설치 위치를 입력하세요." : "설비 기준으로 설치 위치를 입력하세요."}</p>
      {coordinateFields}
      {!surfaces.length && <p className={styles.help}>내벽·문에 부착하려면 2단계에서 캐비넷 외관을 구성하세요.</p>}
    </>}
  </fieldset>;
}
