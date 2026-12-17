import { useRef } from "react";
import { normalizeSurfaceRegion } from "../model/textureSurfaceMapping.js";
import { fitCutout, resizeRegion } from "../model/visionCutout.js";
import { IMAGE_CORNERS, UNIT_QUAD } from "../model/imageHomography.js";
import ProjectiveImage from "./ProjectiveImage";
import styles from "./VisionSurfaceRegionFields.module.css";

const full = { x: 0, y: 0, width: 1, height: 1 };
function edgeFraction(distance, length) {
  const snap = Math.min(3, length * .02);
  if (distance <= snap) return 0;
  if (distance >= length - snap) return 1;
  return distance / length;
}

// The texture UVs are local to the region. Clip there first, then place
// that result inside the complete physical face, just like the world shader.
export default function VisionSurfaceRegionFields({ projection, surface, source, transform, locked, grid, onChange, onLoad }) {
  const region = projection.targetRegion;
  const selected = region ?? full;
  const start = useRef(null);
  const editable = Boolean(region && onChange);
  function pointer(event) {
    const box = event.currentTarget.getBoundingClientRect();
    return [edgeFraction(event.clientX - box.left, box.width), edgeFraction(box.bottom - event.clientY, box.height)];
  }
  function begin(event) {
    if (!editable || event.button !== 0 || start.current) return;
    const index = event.target.closest("[data-corner]")?.dataset.corner;
    start.current = { point: pointer(event), region, id: event.pointerId, corner: index === undefined ? null : Number(index),
      move: Boolean(event.target.closest("[data-area]")), clientX: event.clientX, clientY: event.clientY };
    event.currentTarget.setPointerCapture(event.pointerId);
  }
  function drag(event) {
    const from = start.current;
    if (!from || from.id !== event.pointerId || (!from.started && Math.hypot(event.clientX - from.clientX, event.clientY - from.clientY) < 2)) return;
    const [x, y] = pointer(event), [u, v] = from.point;
    const base = from.region;
    let next;
    if (from.corner !== null) {
      next = resizeRegion(base, from.corner, [x, y], locked);
    } else if (from.move) {
      next = { ...base, x: Math.max(0, Math.min(1 - base.width, base.x + x - u)),
        y: Math.max(0, Math.min(1 - base.height, base.y + y - v)) };
    } else {
      const rect = normalizeSurfaceRegion({ x: Math.min(u, x), y: Math.min(v, y), width: Math.abs(u - x), height: Math.abs(v - y) });
      next = locked ? fitCutout(rect, surface, base.width * surface.width / (base.height * surface.height), true) : rect;
    }
    onChange({ targetRegion: next }, !from.started);
    from.started = true;
  }
  function finish(event) {
    if (start.current?.id === event.pointerId) start.current = null;
  }
  return <div className={styles.region} role="group" aria-label="전체 적용면에서의 영상 위치"
    style={{ "--face-ratio": surface.width / surface.height }} data-editable={editable}
    onPointerDown={begin} onPointerMove={drag} onPointerUp={finish} onPointerCancel={finish} onLostPointerCapture={finish}>
    <div data-area className={styles.area} style={{ left: selected.x * 100 + "%", bottom: selected.y * 100 + "%",
      width: selected.width * 100 + "%", height: selected.height * 100 + "%" }}>
      {source && <ProjectiveImage source={source} transform={transform} opacity={projection.opacity} onLoad={onLoad} />}
      {editable && UNIT_QUAD.map(([x, y], i) => <button key={i} type="button" className={styles.handle} data-corner={i}
        aria-label={`적용 영역 ${IMAGE_CORNERS[i]}`} style={{ left: x * 100 + "%", bottom: y * 100 + "%" }}
        onKeyDown={(event) => {
          const delta = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[event.key];
          if (!delta) return;
          event.preventDefault();
          const point = [region.x + region.width * x, region.y + region.height * y].map((v, axis) => v + delta[axis] * .01);
          onChange({ targetRegion: resizeRegion(region, i, point, false) });
        }} />)}
    </div>
    {grid && <div className={styles.grid} />}
  </div>;
}
