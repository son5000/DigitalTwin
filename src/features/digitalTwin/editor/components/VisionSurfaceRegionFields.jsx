import { useRef, useState } from "react";
import { normalizeSurfaceRegion } from "../model/textureSurfaceMapping.js";
import NumericField from "./NumericField";
import styles from "./VisionSurfaceRegionFields.module.css";
import fields from "./MonitoringSettingsPanel.module.css";

const full = { x: 0, y: 0, width: 1, height: 1 };
export default function VisionSurfaceRegionFields({ region, surface, layerOrder, onChange }) {
  const start = useRef(null);
  const [draft, setDraft] = useState(null);
  const selected = draft ?? region ?? full;
  const pointer = (event) => {
    const box = event.currentTarget.getBoundingClientRect();
    return { x: Math.max(0, Math.min(1, (event.clientX - box.left) / box.width)),
      y: Math.max(0, Math.min(1, 1 - (event.clientY - box.top) / box.height)) };
  };
  const rectangle = (end) => normalizeSurfaceRegion({ x: Math.min(start.current.x, end.x), y: Math.min(start.current.y, end.y),
    width: Math.abs(start.current.x - end.x), height: Math.abs(start.current.y - end.y) });
  return <fieldset className={fields.settingsGroup}><legend>영상 적용 범위</legend>
    <label className={fields.field}><span>표시할 범위</span><select value={region ? "REGION" : "FULL"} onChange={(event) => { setDraft(null); onChange({ targetRegion: event.target.value === "FULL" ? null : { x: .25, y: .25, width: .5, height: .5 } }); }}>
      <option value="FULL">면 전체</option><option value="REGION">부분 영역</option>
    </select></label>
    {region && <>
      <p className={fields.help}>선택한 면을 정면에서 본 영역입니다. 드래그하거나 아래 수치로 영상이 표시될 범위를 지정하세요.</p>
      <svg className={styles.region} viewBox="0 0 100 100" preserveAspectRatio="none" role="img" aria-label="영상 적용 영역. 아래 위치와 크기 입력으로도 조절할 수 있습니다."
        style={{ aspectRatio: Math.max(.5, Math.min(2, surface.width / surface.height)) }}
        onPointerDown={(event) => { if (event.button !== 0) return; event.preventDefault(); start.current = pointer(event); event.currentTarget.setPointerCapture(event.pointerId); }}
        onPointerMove={(event) => { if (start.current) setDraft(rectangle(pointer(event))); }}
        onPointerUp={(event) => { if (!start.current) return; const value = rectangle(pointer(event)); start.current = null; setDraft(null); onChange({ targetRegion: value }); event.currentTarget.releasePointerCapture(event.pointerId); }}
        onPointerCancel={() => { start.current = null; setDraft(null); }}>
        <rect width="100" height="100" className={styles.face} />
        <rect x={selected.x * 100} y={(1 - selected.y - selected.height) * 100} width={selected.width * 100} height={selected.height * 100} className={styles.selection} />
      </svg>
      <div className={fields.rangeGrid}>{[["x", "왼쪽에서"], ["y", "아래쪽에서"], ["width", "가로 범위"], ["height", "세로 범위"]].map(([key, label]) =>
        <NumericField key={key} label={label} unit="%" displayPrecision={2} step={1} min={key === "x" || key === "y" ? 0 : 1}
          value={region[key] * 100} onChange={(value) => onChange({ targetRegion: normalizeSurfaceRegion({ ...region, [key]: value / 100 }) })} />)}</div>
    </>}
    <NumericField label="겹침 순서" displayPrecision={0} min={0} step={1} value={layerOrder} onChange={(value) => onChange({ layerOrder: Math.max(0, Math.min(100, Math.round(value))) })} />
    <p className={fields.help}>같은 면에 여러 영상을 연결할 수 있습니다. 겹침 순서가 큰 영상이 위에 표시됩니다. 같은 번호는 나중에 추가한 영상이 위에 표시됩니다.</p>
  </fieldset>;
}
