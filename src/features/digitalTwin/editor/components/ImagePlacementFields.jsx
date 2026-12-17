import { getEnclosureSurfaces } from "../model/equipmentEnclosure.js";
import { IMAGE_PLANES, normalizeSurfaceRegion } from "../model/textureSurfaceMapping.js";
import { isImageOnlyBinding, usesVisionCamera, visionProjectionSettings } from "../model/visionSurfaceBinding.js";
import { fitCutout, placeCutout, sourceCorners } from "../model/visionCutout.js";
import NumericField from "./NumericField";
import styles from "./ImageTransformEditor.module.css";

export default function ImagePlacementFields({ sensor, equipment, face, imageRatio, locked, onLock, onChange }) {
  const p = sensor.textureProjection;
  const camera = usesVisionCamera(sensor);
  const surfaces = getEnclosureSurfaces(equipment).filter((surface) => !surface.id.endsWith("-doors-outside") || (p.kind === "VISION" && p.target === "PROXY"));
  const region = p.targetRegion;
  const showDirections = p.kind === "VISION" && p.target !== "PROXY";
  const selectedFace = p.surfaceId || (p.kind === "VISION" && p.surfaceMapping ? "PICKED" : showDirections ? p.imagePlane : "");
  function selectFace(value) {
    if (value === "PICKED") return;
    const direction = showDirections && Object.hasOwn(IMAGE_PLANES, value);
    onChange({ surfaceId: direction ? "" : value, surfaceMapping: null, ...(direction && { imagePlane: value }) });
  }
  function fit(rect) {
    const next = fitCutout(rect, face, imageRatio * p.cropWidth / p.cropHeight);
    onChange(placeCutout(sourceCorners(p), next));
  }
  function editRegion(key, value) {
    const next = { ...region, [key]: value / 100 };
    if (key === "width" || key === "height") {
      if (locked) {
        const factor = Math.max(.01 / region.width, .01 / region.height,
          Math.min(next[key] / region[key], (1 - region.x) / region.width, (1 - region.y) / region.height));
        next.width = region.width * factor;
        next.height = region.height * factor;
      }
    } else next[key] = Math.min(next[key], 1 - region[key === "x" ? "width" : "height"]);
    onChange({ targetRegion: normalizeSurfaceRegion(next) });
  }
  return <>
    <fieldset><legend>적용 위치</legend>
      {p.kind === "VISION" && !isImageOnlyBinding(sensor) && <label className={styles.field}><span>영상 적용 방식</span>
        <select value={camera ? "CAMERA" : "SURFACE"} onChange={(event) => onChange(visionProjectionSettings(sensor, equipment.id, event.target.value))}>
          <option value="SURFACE">선택한 면에 적용</option><option value="CAMERA">카메라 화각으로 투영</option>
        </select>
      </label>}
      <label className={styles.field}><span>적용할 모델</span><select value={p.target} onChange={(event) => onChange({ target: event.target.value, meshPath: null, meshName: "", surfaceMapping: null, surfaceId: "" })}><option value="ACTUAL">스캔</option><option value="PROXY">도형</option><option value="BOTH">스캔 + 도형</option></select></label>
      {camera ? <p className={styles.hint}>카메라 화각 안에서 가장 가까운 표면에 투영합니다.</p> : <>
        {(p.kind === "VISION" || p.target !== "ACTUAL") && <label className={styles.field}>
          <span>{p.target === "ACTUAL" ? "스캔 적용면" : "도형 적용면"}</span>
          <select value={selectedFace} onChange={(event) => selectFace(event.target.value)}>
            {p.kind === "VISION" && !selectedFace && <option value="" disabled hidden>{surfaces.length ? "적용면 선택" : "3D에서 면을 선택하세요"}</option>}
            {p.kind === "THERMAL" && <option value="">카메라에 보이는 면</option>}
            {selectedFace === "PICKED" && <option value="PICKED">3D에서 선택한 표면</option>}
            {p.surfaceId && !surfaces.some((s) => s.id === p.surfaceId) && <option value={p.surfaceId}>적용면을 다시 선택하세요</option>}
            {p.target !== "ACTUAL" && surfaces.length > 0 && <optgroup label="설비 표면">
              {surfaces.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
            </optgroup>}
            {showDirections && <optgroup label="기준 방향">
              {Object.entries(IMAGE_PLANES).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </optgroup>}
          </select>
        </label>}
        {p.meshPath !== null && <p className={styles.hint}>선택한 스캔 · {p.meshName || "이름 없음"} <button type="button" onClick={() => onChange({ meshPath: null, meshName: "", surfaceMapping: null })}>스캔 전체</button></p>}
      </>}
    </fieldset>
    {face && <fieldset><legend>영상 적용 범위</legend>
      <div className={styles.fields}>
        <button type="button" aria-pressed={!region} onClick={() => { if (region) onChange(placeCutout(sourceCorners(p), null)); }}>면 전체</button>
        <button type="button" aria-pressed={Boolean(region)} onClick={() => { if (!region) fit({ x: .25, y: .25, width: .5, height: .5 }); }}>부분 영역</button>
      </div>
      {region && <>
        <label className={styles.check}><input type="checkbox" checked={locked} onChange={(event) => onLock(event.target.checked)} />가로·세로 비율 유지</label>
        <div className={styles.fields}>
          {[["width", "너비"], ["height", "높이"], ["x", "왼쪽 여백"], ["y", "아래 여백"]].map(([key, label]) =>
            <NumericField key={key} label={label} unit="%" displayPrecision={2} step={1} min={key === "x" || key === "y" ? 0 : 1}
              value={region[key] * 100} onChange={(value) => editRegion(key, value)} />)}
        </div>
        <button type="button" onClick={() => fit(region)}>자른 모양과 비율로 맞춤</button>
      </>}
    </fieldset>}
  </>;
}
