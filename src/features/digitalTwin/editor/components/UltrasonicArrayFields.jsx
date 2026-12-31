import { connectionFor } from "../model/sensorConnections.js";
import { createId } from "../model/equipmentDetailModel.js";
import { referenceSpaces } from "../model/sensorReference.js";
import { CHANNEL_COUNT, normalizeUltrasonicArray } from "../model/ultrasonicArray.js";
import { ultrasonicGroupOptions, ultrasonicPlacement } from "../model/ultrasonicPlacement.js";
import styles from "./MonitoringSettingsPanel.module.css";

const labels = { LEFT: "왼쪽", RIGHT: "오른쪽", TOP: "위쪽", BOTTOM: "아래쪽" };

export default function UltrasonicArrayFields({ sensor, sensors, equipment, onChange }) {
  const array = normalizeUltrasonicArray(sensor.ultrasonicArray);
  const sensorId = connectionFor(sensor, "ULTRASONIC")?.serverSensorId;
  const vertical = array.orientation === "VERTICAL";
  const sides = vertical ? ["TOP", "BOTTOM"] : ["LEFT", "RIGHT"];
  const reversed = array.firstChannelSide === sides[1];
  function update(change) { onChange(sensor.id, { ultrasonicArray: { ...array, ...change } }); }

  return <fieldset className={styles.settingsGroup} data-setup-field="sensor-array">
    <legend>초음파 센서 배열</legend>
    <div className={styles.rangeGrid}>
      <label className={styles.field}><span>배치 방향</span>
        <select value={array.orientation} onChange={(event) => update({ orientation: event.target.value,
          firstChannelSide: vertical ? (reversed ? "RIGHT" : "LEFT") : (reversed ? "BOTTOM" : "TOP") })}>
          <option value="HORIZONTAL">가로</option><option value="VERTICAL">세로</option>
        </select>
      </label>
      <label className={styles.field}><span>1번 위치 · 정면 기준</span>
        <select value={array.firstChannelSide} onChange={(event) => update({ firstChannelSide: event.target.value })}>
          {sides.map((side) => <option key={side} value={side}>{labels[side]}</option>)}
        </select>
      </label>
    </div>
    <div className={styles.arrayPreview}>
      <svg width={vertical ? 38 : 114} height={vertical ? 114 : 38} viewBox={vertical ? "0 0 38 114" : "0 0 114 38"} aria-hidden="true">
        <g transform={vertical ? "translate(38 0) rotate(90)" : undefined}>
          <rect width="114" height="38" fill="#c7d3d9" />
          <rect x={reversed ? 109 : 2} width="3" height="38" fill="#1764d6" />
          {Array.from({ length: CHANNEL_COUNT }, (_, i) => <circle key={i} cx={11.5 + i * 13} cy="19" r="4.5" fill="#080a0c" />)}
        </g>
      </svg>
      <div><strong>1번 {labels[array.firstChannelSide]} · 8번 {labels[sides[reversed ? 0 : 1]]}</strong>
        <div className={styles.help}>파란 띠가 1번입니다.</div>
      </div>
    </div>
    {sensorId && <label className={styles.field}><span>0 dBFS 환산값 (dB)</span>
      <input type="number" step="any" placeholder="보정값 미설정"
        value={array.calibratedSensorId === String(sensorId) ? array.dbOffset ?? "" : ""}
        onChange={(event) => update({ calibratedSensorId: String(sensorId),
          dbOffset: event.target.value === "" ? undefined : event.target.valueAsNumber })} />
    </label>}
    {!sensor.surfaceMount && sensor.referenceKey && <FreePlacementGroup
      sensor={sensor} sensors={sensors} equipment={equipment} array={array} update={update} />}
  </fieldset>;
}

function FreePlacementGroup({ sensor, sensors, equipment, array, update }) {
  const slots = referenceSpaces(equipment);
  const placement = ultrasonicPlacement(sensor, equipment, slots);
  if (!placement) return null;
  const groups = new Map();
  for (const { item, reason } of ultrasonicGroupOptions(sensor, sensors, equipment, slots, placement)) {
    if (reason || item.referenceKey !== sensor.referenceKey || item.surfaceMount) continue;
    const name = item.ultrasonicArray?.groupName?.trim();
    if (name) groups.set(name, [...(groups.get(name) ?? []), item.name]);
  }
  const group = array.groupName.trim();
  return <label className={styles.field}><span>센서 그룹</span>
    <select value={!group ? "reference" : groups.has(group) ? "group:" + group : "single"}
      onChange={({ target: { value } }) => update({
        groupName: value === "single" ? createId("US_GROUP") : value === "reference" ? "" : value.slice(6),
      })}>
      <option value="single">단독 사용</option>
      <option value="reference">기준좌표 그룹에 합류</option>
      {Array.from(groups, ([name, members]) =>
        <option key={name} value={"group:" + name}>{members.join(", ")}와 함께</option>)}
    </select>
  </label>;
}
