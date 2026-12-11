import { useState } from "react";
import { getSensorMountSurfaces } from "../model/equipmentEnclosure.js";
import { getSensorMarkerDiameter } from "../model/equipmentDetailModel.js";
import { isImageOnlyBinding } from "../model/visionSurfaceBinding.js";
import { DEFAULT_SENSOR_ALIGNMENT, SENSOR_LAYOUTS, SENSOR_SPACING, planSensorAlignment, sensorPlacementSnapshot } from "../model/sensorAlignment.js";
import NumericField from "./NumericField";
import styles from "./MonitoringSettingsPanel.module.css";
import layout from "./SensorAlignmentFields.module.css";

const anchors = [[0, 1, "왼쪽 위", "↖"], [.5, 1, "위쪽 중앙", "↑"], [1, 1, "오른쪽 위", "↗"],
  [0, .5, "왼쪽 중앙", "←"], [.5, .5, "정중앙", "·"], [1, .5, "오른쪽 중앙", "→"],
  [0, 0, "왼쪽 아래", "↙"], [.5, 0, "아래쪽 중앙", "↓"], [1, 0, "오른쪽 아래", "↘"]];

export default function SensorAlignmentFields({ equipment, sensors, selectedSensor, onApply }) {
  const eligible = sensors.filter((sensor) => !isImageOnlyBinding(sensor) && sensor.equipmentIds?.includes(equipment.id));
  const surfaces = getSensorMountSurfaces(equipment);
  const [ids, setIds] = useState([selectedSensor.id]);
  const [surfaceId, setSurfaceId] = useState(selectedSensor.surfaceMount?.surfaceId ?? surfaces[0]?.id ?? "");
  const [settings, setSettings] = useState({ ...DEFAULT_SENSOR_ALIGNMENT });
  const [undo, setUndo] = useState(null);
  const [notice, setNotice] = useState("");
  const selected = ids.map((id) => eligible.find((sensor) => sensor.id === id)).filter(Boolean);
  const plan = planSensorAlignment(equipment, selected, surfaceId, settings);
  const update = (changes) => { setSettings((current) => ({ ...current, ...changes })); setNotice(""); };
  const undoReady = undo && undo.after.every(({ id, snapshot }) => {
    const current = eligible.find((sensor) => sensor.id === id);
    return current && JSON.stringify(sensorPlacementSnapshot(current)) === snapshot;
  });
  const surface = plan.surface;
  const previewWidth = 280, previewHeight = 200, padding = 18;
  const scale = surface ? Math.min((previewWidth - 2 * padding) / surface.width, (previewHeight - 2 * padding) / surface.height) : 1;
  const w = (surface?.width ?? 1) * scale, h = (surface?.height ?? 1) * scale;
  const ox = (previewWidth - w) / 2, oy = (previewHeight - h) / 2;
  function apply() {
    if (plan.error || !plan.patches.length) return;
    const before = selected.filter((sensor) => plan.patches.some(({ id }) => id === sensor.id))
      .map((sensor) => ({ id: sensor.id, changes: structuredClone(sensorPlacementSnapshot(sensor)) }));
    const after = plan.patches.map(({ id, changes }) => ({ id, snapshot: JSON.stringify(sensorPlacementSnapshot({ ...selected.find((sensor) => sensor.id === id), ...changes })) }));
    onApply(plan.patches); setUndo({ before, after });
    setNotice(`${plan.patches.length}개 센서에 적용했습니다. 설치 위치와 방향을 확인하세요.`);
  }
  return <details className={styles.transformDetails}>
    <summary>센서 자동 정렬·일괄 보정</summary>
    <div className={layout.content}>
      <fieldset className={styles.settingsGroup}><legend>적용 항목</legend>
        <label className={styles.check}><input type="checkbox" checked={settings.applyPosition} onChange={(event) => update({ applyPosition: event.target.checked, ...(!event.target.checked && ["NORMAL", "REVERSE"].includes(settings.direction) ? { direction: "AUTO" } : {}) })} />위치 정렬</label>
        <label className={styles.check}><input type="checkbox" checked={settings.applyRotation} onChange={(event) => update({ applyRotation: event.target.checked })} />방향·회전각</label>
        <label className={styles.check}><input type="checkbox" checked={settings.applyOptics} onChange={(event) => update({ applyOptics: event.target.checked })} />화각·관측 거리</label>
      </fieldset>
      {settings.applyPosition && <><label className={styles.field}><span>기준 면</span><select value={surfaceId} onChange={(event) => { setSurfaceId(event.target.value); setNotice(""); }}>
        {!surfaces.some((face) => face.id === surfaceId) && <option value="">기준 면을 선택하세요</option>}
        <optgroup label="문·캐비넷 벽면">{surfaces.filter((face) => !face.id.startsWith("body-")).map((face) => <option key={face.id} value={face.id}>{face.label}</option>)}</optgroup>
        <optgroup label="캐비넷·오브젝트 전체 면">{surfaces.filter((face) => face.id.startsWith("body-")).map((face) => <option key={face.id} value={face.id}>{face.label}</option>)}</optgroup>
      </select></label>
      <p className={styles.help}>{surfaceId.startsWith("body-") ? "설비 크기로 정한 기준 평면입니다. 문 움직임과 관계없이 설비에 고정되며, 굴곡진 스캔 표면에 자동 밀착하지 않습니다." : "선택한 면을 정면에서 본 기준입니다. 문에 배치한 센서는 문을 따라 움직입니다."}</p></>}
      <fieldset className={styles.settingsGroup}><legend>배치할 센서 · {selected.length}개</legend>
        <div className={styles.actionRow}><button type="button" onClick={() => setIds(eligible.map((sensor) => sensor.id))}>전체 선택</button><button type="button" onClick={() => setIds([selectedSensor.id])}>현재 센서만</button></div>
        <div className={layout.sensorList}>{eligible.map((sensor) => <label key={sensor.id} className={styles.check}>
          <input type="checkbox" checked={ids.includes(sensor.id)} onChange={(event) => { setIds((current) => event.target.checked ? [...current, sensor.id] : current.filter((id) => id !== sensor.id)); setNotice(""); }} />
          <span>{ids.includes(sensor.id) ? `${selected.findIndex((item) => item.id === sensor.id) + 1}. ` : ""}{sensor.name}</span>
        </label>)}</div>
        <div className={styles.actionRow}><button type="button" disabled={selected.length < 2} onClick={() => setIds((current) => [...current].reverse())}>배치 순서 반전</button><button type="button" onClick={() => setIds([])}>선택 해제</button></div>
        <p className={styles.help}>선택한 순서대로 배치합니다. 센서를 더 배치하려면 ‘센서 추가’에서 먼저 등록하세요.</p>
      </fieldset>
      {settings.applyPosition && <><label className={styles.field}><span>정렬 방식</span><select value={settings.mode} onChange={(event) => update({ mode: event.target.value })}>{Object.entries(SENSOR_LAYOUTS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
      {settings.mode === "ALIGN" && <p className={styles.help}>여러 센서는 현재 간격을 유지한 묶음으로 정렬합니다.</p>}
      {!["ALIGN", "ALIGN_X", "ALIGN_Y", "CIRCLE"].includes(settings.mode) && <>
        <label className={styles.field}><span>간격 배분</span><select value={settings.spacing} onChange={(event) => update({ spacing: event.target.value })}>{Object.entries(SENSOR_SPACING).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
        {settings.spacing === "FIXED" && <NumericField label="센서 간격" unit="cm" min={0} step={.1} displayPrecision={2} value={settings.gap * 100} onChange={(value) => update({ gap: value / 100 })} />}
        {settings.spacing === "AROUND" && <p className={styles.help}>양끝 간격은 센서 사이 간격의 절반입니다.</p>}
      </>}
      <label className={styles.field}><span>간격 기준</span><select value={settings.basis} onChange={(event) => update({ basis: event.target.value })}><option value="CENTERS">센서 중심점</option><option value="EDGES">센서 모형 외곽</option></select></label>
      {settings.basis === "EDGES" && <p className={styles.help}>센서 모형의 가장 긴 변을 기준으로 간격을 계산합니다.</p>}
      {settings.mode === "GRID" && <div className={styles.rangeGrid}>
        <NumericField label="가로 개수" min={1} max={Math.max(1, selected.length)} step={1} value={settings.columns} onChange={(value) => update({ columns: Math.max(1, Math.round(value)) })} />
        <label className={styles.field}><span>채우기 순서</span><select value={settings.fill} onChange={(event) => update({ fill: event.target.value })}><option value="ROWS">가로 우선</option><option value="COLUMNS">세로 우선</option></select></label>
      </div>}
      {settings.mode === "CIRCLE" ? <NumericField label="시작 각도" unit="°" step={1} displayPrecision={2} value={settings.startAngle} onChange={(value) => update({ startAngle: value })} /> : <div>
        <span className={layout.label}>정렬 위치</span><div className={layout.anchors} role="group" aria-label="정렬 위치">{anchors.map(([x, y, label, symbol]) => <button type="button" key={label} aria-label={label} title={label} aria-pressed={settings.anchorX === x && settings.anchorY === y} onClick={() => update({ anchorX: x, anchorY: y })}>{symbol}</button>)}</div>
        <p className={styles.help}>{anchors.find(([x, y]) => x === settings.anchorX && y === settings.anchorY)?.[2]}{settings.mode !== "ALIGN" ? " · 남는 공간이 있는 축에 적용" : ""}</p>
      </div>}
      <details className={styles.transformDetails}><summary>여백·설치 거리</summary>
        <div className={styles.rangeGrid}>{[["left", "왼쪽 여백"], ["right", "오른쪽 여백"], ["top", "위쪽 여백"], ["bottom", "아래쪽 여백"]].map(([key, label]) => <NumericField key={key} label={label} unit="cm" min={0} step={.1} displayPrecision={2} value={settings[key] * 100} onChange={(value) => update({ [key]: value / 100 })} />)}</div>
        <NumericField label="면에서 센서 중심까지" unit="mm" min={0} max={2000} step={1} displayPrecision={2} value={settings.offset * 1000} onChange={(value) => update({ offset: value / 1000 })} />
      </details></>}
      {settings.applyRotation && <fieldset className={styles.settingsGroup}><legend>방향·회전각</legend>
        <label className={styles.field}><span>회전 적용 방식</span><select value={settings.direction} onChange={(event) => update({ direction: event.target.value })}><option value="AUTO">설비 안쪽 수직 방향 · 기본</option><option value="ABSOLUTE">입력 각도로 지정</option><option value="KEEP">현재 각도에 더하기</option>{settings.applyPosition && <><option value="NORMAL">면 정면 방향</option><option value="REVERSE">면 반대 방향</option></>}</select></label>
        <div className={styles.rangeGrid}>{["X", "Y", "Z"].map((axis) => <NumericField key={axis} label={`${settings.direction === "ABSOLUTE" ? "" : "추가 "}${axis}축 회전`} unit="°" step={1} displayPrecision={2} value={settings[`angle${axis}`]} onChange={(value) => update({ [`angle${axis}`]: value })} />)}</div>
        <p className={styles.help}>{settings.direction === "ABSOLUTE" ? "개별 센서의 X·Y·Z 회전 입력과 같은 기준입니다. 입력값으로 지정합니다." : settings.direction === "KEEP" ? "적용할 때마다 현재 X·Y·Z 값에 입력한 각도를 더합니다." : "면에 수직인 기본 방향에 입력한 각도를 더합니다. 센서 위치에 따라 비스듬히 조준하지 않습니다."} 부착면이 있는 센서는 면 기준, 실측 위치 센서는 설비 기준입니다.</p>
      </fieldset>}
        {settings.applyOptics && <><div className={styles.rangeGrid}>
          <NumericField label="일괄 세로 화각" unit="°" min={10} displayPrecision={2} value={settings.fieldOfView} onChange={(value) => update({ fieldOfView: value })} />
          <NumericField label="일괄 시작 거리" unit="m" min={.01} displayPrecision={2} value={settings.near} onChange={(value) => update({ near: value })} />
          <NumericField label="일괄 끝 거리" unit="m" min={.2} displayPrecision={2} value={settings.far} onChange={(value) => update({ far: value })} />
        </div><p className={styles.help}>선택한 비전·열화상 센서에만 적용합니다.</p></>}
      {surface && <figure className={layout.preview}><svg viewBox={`0 0 ${previewWidth} ${previewHeight}`} role="img" aria-label={`${surface.label} 센서 ${selected.length}개 배치 미리보기`}>
        <rect className={layout.face} x={ox} y={oy} width={w} height={h} />
        {!plan.error && <rect className={layout.inset} x={ox + settings.left * scale} y={oy + settings.top * scale} width={w - (settings.left + settings.right) * scale} height={h - (settings.top + settings.bottom) * scale} />}
        {plan.points.map((point, i) => <g key={selected[i].id}><circle cx={ox + point.u * scale} cy={oy + h - point.v * scale} r={Math.max(6, getSensorMarkerDiameter(selected[i]) * scale / 2)} /><text x={ox + point.u * scale} y={oy + h - point.v * scale} textAnchor="middle" dominantBaseline="central">{i + 1}</text></g>)}
      </svg><figcaption>{(surface.width * 100).toFixed(2)} × {(surface.height * 100).toFixed(2)} cm · 정면 미리보기</figcaption></figure>}
      {plan.error && <p className={layout.error} role="alert">{plan.error}</p>}
      {plan.warnings.map((warning) => <p className={layout.warning} role="status" key={warning}>{warning}</p>)}
      <div className={styles.actionRow}><button type="button" disabled={Boolean(plan.error) || !plan.patches.length || !onApply} onClick={apply}>{settings.applyPosition ? "정렬 적용" : "보정 적용"}</button><button type="button" disabled={!undoReady} onClick={() => { onApply(undo.before); setUndo(null); setNotice("마지막 적용을 취소했습니다."); }}>적용 되돌리기</button></div>
      {notice && <p className={styles.help} role="status">{notice}</p>}
    </div>
  </details>;
}
