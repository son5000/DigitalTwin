import { getSensorMountSurfaces, sensorRotationTowardEquipment } from "../model/equipmentEnclosure";
import NumericField from "./NumericField";
import SensorPositionShortcuts from "./SensorPositionShortcuts";
import { freePlacement, sensorPlacementArea } from "../model/sensorPlacement.js";
import { mountReferenceLabel, referencePositionToSensor, referenceSpaces, sensorReference } from "../model/sensorReference.js";
import styles from "./MonitoringSettingsPanel.module.css";

export default function SensorMountFields({ equipment, sensor, onChange }) {
  const surfaces = getSensorMountSurfaces(equipment);
  const spaces = referenceSpaces(equipment);
  const mount = sensor.surfaceMount;
  const reference = sensorReference(sensor, equipment, spaces);
  const { pose } = reference;
  const missing = sensor.referenceKey && sensor.referenceKey !== "EQUIPMENT" && !reference.slot;
  const selected = sensor.referenceKey && !missing;
  // Old drawer placements keep their pose until the user edits their coordinates.
  const free = sensor.scanSlotMount ? { ...sensor, ...freePlacement(pose) } : sensor;
  const editing = free === sensor ? reference : sensorReference(free, equipment, spaces);
  const area = selected && sensorPlacementArea(free, equipment, editing);
  function update(changes) { onChange(sensor.id, changes); }
  function move(changes) {
    update(sensor.scanSlotMount ? { ...freePlacement(pose), ...changes } : changes);
  }
  function setPosition(axis, value) {
    const next = { ...editing.position, [axis]: value };
    move({ position: referencePositionToSensor(next, editing, free, equipment) });
  }
  const shortcuts = area && <SensorPositionShortcuts area={area} onChange={move} />;
  function attach(id) {
    const surface = surfaces.find((item) => item.id === id);
    if (!surface) return;
    const surfaceMount = { equipmentId: equipment.id, surfaceId: id, u: surface.width / 2, v: surface.height / 2, offset: .025 };
    update({ mountMode: "EQUIPMENT", equipmentIds: [equipment.id, ...sensor.equipmentIds.filter((value) => value !== equipment.id)], scanSlotMount: null, surfaceMount,
      rotation: sensorRotationTowardEquipment(equipment, null, surfaceMount) });
  }
  return <fieldset className={styles.settingsGroup} data-setup-field="sensor-mount"><legend>센서 부착 위치 · 필수</legend>
    <label className={styles.field}><span>기준좌표</span>
      <select required value={selected ? sensor.referenceKey : ""} onChange={(event) => move({ referenceKey: event.target.value })}>
        {!selected && <option value="" disabled hidden>기준좌표를 선택하세요</option>}
        <option value="EQUIPMENT">{mountReferenceLabel()}</option>
        {spaces.map((space, index) => <option value={space.id} key={space.id}>{mountReferenceLabel(space, index)}</option>)}
      </select>
    </label>
    {missing && <p role="alert">선택한 공간이 없습니다. 기준좌표를 다시 선택하세요.</p>}
    {selected && <>
      <label className={styles.field}><span>설치 방식</span>
        <select value={mount ? "SURFACE" : "FREE"} onChange={(event) => event.target.value === "SURFACE" ? attach(surfaces[0]?.id) : update(freePlacement(pose))}>
          <option value="SURFACE" disabled={!surfaces.length}>표면에 부착</option>
          <option value="FREE">자유 배치</option>
        </select>
      </label>
      {mount && reference.position && <output className={styles.arrayCoordinates} aria-label="기준점에서 센서 중심까지의 좌표">
        {["x", "y", "z"].map((axis) => <span key={axis}>{axis.toUpperCase()} {Number(reference.position[axis].toFixed(4))} m</span>)}
      </output>}
      {mount ? <>
        <label className={styles.field}><span>부착면</span><select value={mount.surfaceId} onChange={(event) => attach(event.target.value)}>{!pose.surface && <option value={mount.surfaceId}>부착면을 다시 선택하세요</option>}{surfaces.map((surface) => <option value={surface.id} key={surface.id}>{surface.label}</option>)}</select></label>
        {pose.surface ? <>
          {shortcuts}
          <p className={styles.help}>선택한 부착면을 정면에서 본 왼쪽 아래 기준입니다. 방향은 선택한 면을 기준으로 조절합니다.</p>
          <NumericField displayPrecision={1} label="왼쪽 끝에서 X" unit="cm" min={0} step={.1} value={mount.u * 100} onChange={(u) => update({ surfaceMount: { ...mount, u: Math.max(0, Math.min(pose.surface.width, u / 100)) } })} />
          <NumericField displayPrecision={1} label="아래쪽 끝에서 Y" unit="cm" min={0} step={.1} value={mount.v * 100} onChange={(v) => update({ surfaceMount: { ...mount, v: Math.max(0, Math.min(pose.surface.height, v / 100)) } })} />
          <NumericField label="표면에서 센서 중심까지" unit="mm" min={0} step={1} value={mount.offset * 1000} onChange={(value) => update({ surfaceMount: { ...mount, offset: Math.max(0, Math.min(2, value / 1000)) } })} />
          {!pose.surface.visible && <p className={styles.help}>문은 숨겨져 있습니다. 센서는 열린 문에 부착된 위치입니다.</p>}
          {pose.adjusted && <p role="alert">외관 크기가 바뀌어 센서가 가장자리로 이동했습니다. 부착 위치를 다시 확인하세요.</p>}
        </> : <p role="alert">외관이나 문 구성이 바뀌었습니다. 부착면을 다시 지정하세요.</p>}
      </> : <>
        {shortcuts}
        <div className={styles.rangeGrid}>{["x", "y", "z"].map((axis) =>
          <NumericField displayPrecision={4} key={axis} label={`${axis.toUpperCase()} 위치`} unit="m" step={.01}
            value={editing.position?.[axis] ?? 0} onChange={(value) => setPosition(axis, value)} />)}</div>
        <p className={styles.help}>선택한 기준점에서 안쪽은 −Z입니다.</p>
    </>}
    </>}
  </fieldset>;
}
