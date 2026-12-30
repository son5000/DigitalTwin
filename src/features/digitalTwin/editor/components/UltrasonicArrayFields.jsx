import { connectionFor } from "../model/sensorConnections.js";
import { referenceSpaces, spaceReferenceLabel } from "../model/sensorReference.js";
import { CHANNEL_COUNT, normalizeUltrasonicArray } from "../model/ultrasonicArray.js";
import { ultrasonicGroupChange, ultrasonicGroupOptions, ultrasonicPlacement } from "../model/ultrasonicPlacement.js";
import styles from "./MonitoringSettingsPanel.module.css";

const labels = { LEFT: "왼쪽", RIGHT: "오른쪽", TOP: "위쪽", BOTTOM: "아래쪽" };

export default function UltrasonicArrayFields({ sensor, sensors, equipment, onChange }) {
  const array = normalizeUltrasonicArray(sensor.ultrasonicArray);
  const sensorId = connectionFor(sensor, "ULTRASONIC")?.serverSensorId;
  const vertical = array.orientation === "VERTICAL";
  const sides = vertical ? ["TOP", "BOTTOM"] : ["LEFT", "RIGHT"];
  const reversed = array.firstChannelSide === sides[1];
  const slots = referenceSpaces(equipment);
  const placement = ultrasonicPlacement(sensor, equipment, slots);
  const spaces = slots.filter((slot) => !slot.physicalKey || slot.physicalKey === slot.id);
  const current = spaces.find((slot) => slot.id === placement?.physicalKey);
  const slotLabel = current?.physicalLabel ?? current?.label;
  const missing = !["AUTO", "EQUIPMENT"].includes(array.spaceKey) && !spaces.some((slot) => slot.id === array.spaceKey);
  const options = ultrasonicGroupOptions(sensor, sensors, equipment, slots, placement);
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
    <label className={styles.field}><span>설치 공간</span>
      <select value={array.spaceKey} onChange={(event) => update({ spaceKey: event.target.value })}>
        {missing && <option value={array.spaceKey} disabled>공간 다시 선택</option>}
        <option value="AUTO">위치에 따라 자동 · {placement ? slotLabel ?? "설비 전체" : "위치 확인 필요"}</option>
        <option value="EQUIPMENT">설비 전체</option>
        {spaces.map((slot, index) => <option key={slot.id} value={slot.id}>{slot.physicalLabel ?? spaceReferenceLabel(slot, index)}</option>)}
      </select>
    </label>
    <fieldset className={styles.arrayGroup}>
      <legend>공간 내 그룹 · {1 + options.filter((option) => option.checked).length}대</legend>
      <div className={styles.arrayMembers}>
        <div className={styles.check}><span>{sensor.name || "초음파 센서"}</span><span>현재 센서</span></div>
        {options.map((option) => {
          const { item, checked, reason } = option;
          const serial = connectionFor(item, "ULTRASONIC").serialNumber;
          return <label className={styles.check} key={item.id}>
            <input type="checkbox" checked={checked} disabled={Boolean(reason)} onChange={(event) => {
              const changes = ultrasonicGroupChange(sensor, option, event.target.checked);
              if (changes) onChange(item.id, changes);
            }} />
            <span>{item.name || "초음파 센서"}{serial && <small>{serial}</small>}</span>
            {reason && <span>{reason}</span>}
          </label>;
        })}
      </div>
    </fieldset>
    {missing && <p role="alert">구획이 변경되었습니다. 설치 공간을 다시 선택하세요.</p>}
  </fieldset>;
}
