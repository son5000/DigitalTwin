import VisionRefreshButton from "./VisionRefreshButton";
import { useContext, useEffect, useEffectEvent, useId, useLayoutEffect, useRef, useState } from "react";
import { downloadCorrectedImage } from "../model/correctedImage.js";
import { regionImageSurface, resolveImageSurface } from "../model/textureSurfaceMapping.js";
import { usesVisionCamera } from "../model/visionSurfaceBinding.js";
import { NumericFieldPrecisionContext, numericFieldPolicy } from "./numericFieldPrecision.js";
import { DEFAULT_IMAGE_TRANSFORM, normalizeSensorProjection, sensorImageTransform } from "../model/sensorImageTransform";
import { DEFAULT_PERSPECTIVE, IMAGE_CORNERS, UNIT_QUAD, homographyFromQuads, projectPoint } from "../model/imageHomography";
import { FULL_VIEW, cropCorners, cropInView, panView, resizeCrop, zoomAt, zoomView } from "../model/imageEditGeometry.js";
import { boundQuad, cutoutFromCrop, sourceCorners } from "../model/visionCutout.js";
import NumericField from "./NumericField";
import ImagePlacementFields from "./ImagePlacementFields";
import VisionSurfaceRegionFields from "./VisionSurfaceRegionFields";
import ProjectionScenePreview from "./ProjectionScenePreview";
import ProjectiveImage from "./ProjectiveImage";
import styles from "./ImageTransformEditor.module.css";

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const rounded = (value) => Number(value.toFixed(2));

function PrecisionField({ label, value, unit, step, min = -Infinity, max = Infinity, onChange }) {
  const maxPrecision = useContext(NumericFieldPrecisionContext);
  const policy = numericFieldPolicy({ displayPrecision: 6, step, min, maxPrecision });
  const display = (value) => Number(value.toFixed(policy.precision));
  const change = (value) => onChange(policy.round(clamp(value, policy.min, max)));
  const inputId = useId();
  const [draft, setDraft] = useState(null);
  const commit = () => {
    const next = Number(draft);
    if (draft !== null && draft.trim() && Number.isFinite(next)) change(next);
    setDraft(null);
  };
  return <div className={styles.precisionField}>
    <label htmlFor={inputId}>{label} <small>{unit}</small></label>
    <span className={styles.numberControl}>
      <button type="button" aria-label={`${label} 감소`} disabled={value <= policy.min} onClick={() => change(display(value - policy.step))}>−</button>
      <input id={inputId} type="number" step={policy.step} min={Number.isFinite(policy.min) ? policy.min : undefined} max={Number.isFinite(max) ? max : undefined}
        value={draft ?? display(value)} onChange={(event) => setDraft(event.target.value)} onBlur={commit}
        onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); if (event.key === "Escape") { event.stopPropagation(); setDraft(null); } }} />
      <button type="button" aria-label={`${label} 증가`} disabled={value >= max} onClick={() => change(display(value + policy.step))}>+</button>
    </span>
  </div>;
}

export default function ImageTransformEditor({ sensor: savedSensor, equipment, cameraController, source, onApply, onExport, serverFrame, onRefresh }) {
  const [draft, setDraft] = useState(null);
  const isOpen = draft !== null;
  const p = draft ?? savedSensor.textureProjection;
  const sensor = isOpen ? { ...savedSensor, textureProjection: p } : savedSensor;
  const face = p.kind === "VISION" && !usesVisionCamera(sensor)
    ? resolveImageSurface(equipment, { ...p, targetRegion: null }) : null;
  const surface = face ? regionImageSurface(face, p.targetRegion) : { width: sensor.aspectRatio || 1, height: 1 };
  const transform = sensorImageTransform(sensor);
  const dialog = useRef(null);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState("");
  const gesture = useRef(null);
  const id = useId();
  const [tab, setTab] = useState("PLACE");
  const [layout, setLayout] = useState("FLAT");
  const [resultOnly, setResultOnly] = useState(false);
  const [regionLocked, setRegionLocked] = useState(true);
  const [naturalSize, setNaturalSize] = useState(null);
  const controls = useRef(null);
  const [freeCrop, setFreeCrop] = useState(true);
  const [step, setStep] = useState(.1);
  const [locked, setLocked] = useState(true);
  const [grid, setGrid] = useState(true);
  const preview = useRef(null), stage = useRef(null);
  const [view, setView] = useState(FULL_VIEW);
  const [history, setHistory] = useState({ past: [], future: [] });
  const [perspectiveMode, setPerspectiveMode] = useState("source");
  const [perspectiveError, setPerspectiveError] = useState("");
  const [lockedBounds, setLockedBounds] = useState(null);
  const actual = naturalSize?.url === source ? naturalSize : null;
  const width = actual?.width || transform.source.width, height = actual?.height || transform.source.height;
  const pixelUnits = Boolean(width && height);
  const crop = { x: p.cropX * (width || 100), y: (1 - p.cropY - p.cropHeight) * (height || 100), width: p.cropWidth * (width || 100), height: p.cropHeight * (height || 100) };
  const sourceWidth = width || 100, sourceHeight = height || 100;
  const ratio = surface.width / surface.height;
  const placement = tab === "PLACE";
  const placingFace = Boolean(placement && face);
  const showScene = Boolean(cameraController && layout !== "FLAT");
  const showFlat = !showScene || layout === "BOTH";
  const showResult = !placement && !showScene && resultOnly;
  useLayoutEffect(() => {
    if (!isOpen || !cameraController) return;
    let resume, retry;
    function pause() {
      resume = cameraController.current?.pauseForProjectionEdit?.();
      if (!resume) retry = setTimeout(pause, 250);
    }
    pause();
    return () => { clearTimeout(retry); resume?.(); };
  }, [cameraController, isOpen]);
  const cropMode = tab === "CROP";
  const perspectiveModeActive = tab === "PERSPECTIVE";
  const sourceMode = cropMode || (perspectiveModeActive && perspectiveMode === "source");
  const quadCrop = cropMode && freeCrop;
  const cornerPoints = cropMode && !quadCrop ? cropCorners(p) : sourceMode
    ? (quadCrop ? sourceCorners(p) : p.perspective.source).map(([u, v]) => [p.cropX + u * p.cropWidth, p.cropY + v * p.cropHeight])
    : p.perspective.target.map((point) => projectPoint(transform.rectifiedUvToTargetUv, point));
  const polygon = cornerPoints.map(([u, v]) => `${u},${1 - v}`).join(" ");
  const left = Math.min(0, ...cornerPoints.map(([u]) => u)) - .12, bottom = Math.min(0, ...cornerPoints.map(([, v]) => v)) - .12;
  const autoBounds = [left, bottom, Math.max(1, ...cornerPoints.map(([u]) => u)) + .12 - left, Math.max(1, ...cornerPoints.map(([, v]) => v)) + .12 - bottom];
  const frame = !sourceMode && perspectiveModeActive ? lockedBounds ?? autoBounds : FULL_VIEW;
  const bounds = [frame[0] + view[0] * frame[2], frame[1] + view[1] * frame[3], frame[2] * view[2], frame[3] * view[3]];
  const previewRatio = sourceMode ? sourceWidth / sourceHeight : ratio * frame[2] / frame[3];
  const viewBox = `${bounds[0]} ${1 - bounds[1] - bounds[3]} ${bounds[2]} ${bounds[3]}`;
  const minCrop = pixelUnits ? [1 / width, 1 / height] : [1e-6, 1e-6];
  const viewMode = cropMode || perspectiveModeActive;
  const magnification = viewMode ? 1 / view[2] : p.zoom;

  function resetView() { setView(FULL_VIEW); setLockedBounds(null); }
  function switchPerspective(mode) { resetView(); setPerspectiveMode(mode); }
  function remember(wheelTime) {
    setHistory((state) => ({
      past: wheelTime != null && state.wheelTime != null && wheelTime - state.wheelTime <= 350
        ? state.past : [...state.past.slice(-79), p],
      future: [], wheelTime,
    }));
  }
  function change(values, record = true, wheelTime) {
    setPerspectiveError("");
    if (record) remember(wheelTime);
    setDraft((current) => normalizeSensorProjection({ ...current, ...values, equipmentId: equipment.id }));
  }
  function selectCrop(rect, points = UNIT_QUAD, record = true, wheelTime, base = p) {
    change(cutoutFromCrop(rect, points, base, face, pixelUnits ? width / height : sensor.aspectRatio, regionLocked), record, wheelTime);
  }
  function undo() {
    if (!history.past.length) return;
    if (cropMode) setFreeCrop(true);
    resetView();
    setPerspectiveError("");
    setDraft(history.past.at(-1));
    setHistory({ past: history.past.slice(0, -1), future: [p, ...history.future] });
  }
  function redo() {
    if (!history.future.length) return;
    if (cropMode) setFreeCrop(true);
    resetView();
    setPerspectiveError("");
    setDraft(history.future[0]);
    setHistory({ past: [...history.past, p], future: history.future.slice(1) });
  }
  function switchTab(next) {
    resetView();
    setResultOnly(false);
    setPerspectiveError("");
    setTab(next);
    if (controls.current) controls.current.scrollTop = 0;
  }
  async function saveImage() {
    if (!source || exporting) return;
    setExportError("");
    setExporting(true);
    try {
      await downloadCorrectedImage(source, transform, ratio, p.opacity, sensor.name);
    } catch (error) {
      setExportError(error.name === "Error" ? error.message : "보정 이미지를 저장하지 못했습니다. 원본 이미지를 확인하세요.");
    } finally {
      setExporting(false);
    }
  }
  function open() {
    setExportError("");
    setDraft(normalizeSensorProjection(p));
    switchTab("PLACE");
    setLayout("FLAT");
    setPerspectiveMode("source");
    setFreeCrop(true);
    setRegionLocked(true);
    setHistory({ past: [], future: [] });
    dialog.current.showModal();
  }
  function closeEditor() {
    setDraft(null);
    gesture.current = null;
    dialog.current.close();
  }
  function apply() {
    if (history.past.length) onApply(draft);
    closeEditor();
  }
  function scale(key, value) {
    const other = key === "scaleX" ? "scaleY" : "scaleX";
    if (!locked) { change({ [key]: value / 100 }); return; }
    const factor = clamp(value / 100 / p[key], Math.max(.01 / p[key], .01 / p[other]), Math.min(100 / p[key], 100 / p[other]));
    change({ [key]: p[key] * factor, [other]: p[other] * factor });
  }
  function cropChange(key, value) {
    resetView();
    const next = { ...crop, [key]: value };
    const min = pixelUnits ? 1 : .0001;
    next.x = clamp(next.x, 0, sourceWidth - min); next.y = clamp(next.y, 0, sourceHeight - min);
    next.width = clamp(next.width, min, sourceWidth - next.x); next.height = clamp(next.height, min, sourceHeight - next.y);
    selectCrop({ cropX: next.x / sourceWidth, cropY: 1 - (next.y + next.height) / sourceHeight,
      cropWidth: next.width / sourceWidth, cropHeight: next.height / sourceHeight }, sourceCorners(p));
  }
  function fit(mode) {
    const sourceRatio = sourceWidth * p.cropWidth / (sourceHeight * p.cropHeight);
    const relative = sourceRatio / ratio;
    const contain = mode === "contain";
    change({ scaleX: contain ? Math.min(1, relative) : Math.max(1, relative), scaleY: contain ? Math.min(1, 1 / relative) : Math.max(1, 1 / relative),
      zoom: 1, offsetX: 0, offsetY: 0, pivotX: .5, pivotY: .5, rotation: 0 });
  }
  function updatePerspective(values, record = true) {
    const next = { ...p.perspective, ...values };
    if (!homographyFromQuads(next.source, next.target)) {
      setPerspectiveError("네 점이 교차하거나 너무 가까이 붙었습니다. 왼쪽 위 → 오른쪽 위 → 오른쪽 아래 → 왼쪽 아래 순서를 유지하세요.");
      return;
    }
    change({ perspective: next }, record);
  }
  function updateCorner(index, point, record = true, base = p) {
    if (quadCrop) {
      const next = cornerPoints.map((corner, i) => i === index
        ? point.map((value, axis) => clamp(value, bounds[axis], bounds[axis] + bounds[axis + 2])) : corner);
      const result = boundQuad(next, minCrop);
      if (!result) { setPerspectiveError("모서리가 서로 교차하지 않도록 조절하세요."); return; }
      const { x, y, width, height } = result.box;
      selectCrop({ cropX: x, cropY: y, cropWidth: width, cropHeight: height }, result.quad, record, undefined, base);
      return;
    }
    if (cropMode) {
      selectCrop(resizeCrop(base, index, point, bounds, minCrop), UNIT_QUAD, record, undefined, base);
      return;
    }
    const min = perspectiveMode === "source" ? 0 : -2, max = perspectiveMode === "source" ? 1 : 3;
    const points = p.perspective[perspectiveMode].map((value, i) => i === index ? point.map((v) => clamp(v, min, max)) : value);
    updatePerspective({ enabled: true, [perspectiveMode]: points }, record);
  }
  function zoomBy(factor, anchor = [.5, .5], time) {
    if (viewMode) {
      const minSpan = cropMode ? Math.max(.01, view[2] * minCrop[0] / p.cropWidth, view[3] * minCrop[1] / p.cropHeight) : .01;
      const next = zoomView(view, factor, anchor, minSpan);
      if (next[2] === view[2]) return;
      setView(next);
      if (cropMode) selectCrop(cropInView(p, view, next), sourceCorners(p), true, time);
    } else {
      const next = zoomAt(p, factor, anchor);
      if (next.zoom === p.zoom) return;
      change(next, true, time);
    }
  }
  const wheel = useEffectEvent((event) => {
    if (placingFace || !stage.current || event.ctrlKey || event.metaKey || !event.deltaY) return;
    event.preventDefault();
    if (gesture.current) return;
    const rect = stage.current.getBoundingClientRect();
    const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? rect.height : 1);
    zoomBy(Math.exp(-clamp(delta, -240, 240) * .0015),
      [clamp((event.clientX - rect.left) / rect.width, 0, 1), clamp((rect.bottom - event.clientY) / rect.height, 0, 1)], event.timeStamp);
  });
  useEffect(() => {
    const element = preview.current;
    if (!element) return;
    const handle = (event) => wheel(event);
    element.addEventListener("wheel", handle, { passive: false });
    return () => element.removeEventListener("wheel", handle);
  }, [isOpen, placingFace, showFlat, showResult]);
  function pointerDown(event) {
    if (event.button !== 0 || !source || gesture.current) return;
    const corner = event.target.closest("[data-corner]")?.dataset.corner;
    const pan = viewMode && corner === undefined && view[2] < 1;
    if (perspectiveModeActive && corner === undefined && !pan) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const u = clamp((event.clientX - rect.left) / rect.width, 0, 1), v = clamp((event.clientY - rect.top) / rect.height, 0, 1);
    gesture.current = { id: event.pointerId, x: event.clientX, y: event.clientY, u, v, rect, p, cropMode, pan, view,
      corner: corner === undefined ? null : Number(corner), bounds, startPoint: cornerPoints[corner] };
    if (perspectiveModeActive && perspectiveMode === "target") setLockedBounds(frame);
    event.currentTarget.setPointerCapture(event.pointerId);
  }
  function pointerMove(event) {
    const drag = gesture.current;
    if (!drag || drag.id !== event.pointerId) return;
    if (!drag.started) {
      if (Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 3) return;
      drag.started = true;
      if (!drag.pan || cropMode) remember();
    }
    const dx = (event.clientX - drag.x) / drag.rect.width, dy = (drag.y - event.clientY) / drag.rect.height;
    if (drag.pan) {
      const next = panView(drag.view, dx, dy);
      setView(next);
      if (cropMode) change(cropInView(drag.p, drag.view, next), false);
    } else if (drag.corner !== null) {
      const u = drag.startPoint[0] + dx * drag.bounds[2], v = drag.startPoint[1] + dy * drag.bounds[3];
      const point = cropMode ? [u, v] : perspectiveMode === "source" ? [(u - p.cropX) / p.cropWidth, (v - p.cropY) / p.cropHeight]
        : projectPoint(transform.targetUvToRectifiedUv, [u, v]);
      if (point) updateCorner(drag.corner, point, false, drag.p);
    } else if (drag.cropMode) {
      const u = clamp((event.clientX - drag.rect.left) / drag.rect.width, 0, 1), v = clamp((event.clientY - drag.rect.top) / drag.rect.height, 0, 1);
      const left = Math.min(drag.u, u, 1 - minCrop[0]), top = Math.min(drag.v, v, 1 - minCrop[1]);
      const w = Math.min(1 - left, Math.max(minCrop[0], Math.abs(u - drag.u)));
      const h = Math.min(1 - top, Math.max(minCrop[1], Math.abs(v - drag.v)));
      selectCrop({ cropX: left, cropY: 1 - top - h, cropWidth: w, cropHeight: h }, UNIT_QUAD, false, undefined, drag.p);
    } else {
      change({ offsetX: drag.p.offsetX + dx, offsetY: drag.p.offsetY + dy }, false);
    }
  }
  function finishPointer(event) { if (gesture.current?.id === event.pointerId) { gesture.current = null; setLockedBounds(null); } }
  const field = (key, label, unit = "%", multiplier = 100, min = -1000, max = 1000) => <PrecisionField key={key} label={label} unit={unit} step={step}
    value={p[key] * multiplier} min={min} max={max} onChange={(value) => ["scaleX", "scaleY"].includes(key) ? scale(key, value) : change({ [key]: value / multiplier })} />;

  function measureSource({ currentTarget }) {
    setNaturalSize({ url: source, width: currentTarget.naturalWidth, height: currentTarget.naturalHeight });
  }
  const result = (interactive) => <div className={styles.previewSize}>
    {face ? <VisionSurfaceRegionFields projection={p} source={source} transform={transform} surface={face}
      locked={regionLocked} grid={isOpen && grid} onChange={interactive ? change : undefined} onLoad={measureSource} />
      : <div className={styles.editStage} style={{ "--ratio": ratio }}>
        {source && <ProjectiveImage source={source} transform={transform} opacity={p.opacity} onLoad={measureSource} />}
      </div>}
  </div>;
  const modeLabel = face ? p.targetRegion ? "부분 영역" : "면 전체" : "카메라 화각";
  const hint = !showFlat ? "평면에서 이미지를 직접 편집하려면 ‘평면만’ 또는 ‘함께 보기’를 선택하세요."
    : showResult ? "편집하려면 ‘편집 화면’을 선택하세요."
    : !source ? "영상을 불러오면 편집 결과를 확인할 수 있습니다." : placingFace ? p.targetRegion
    ? "영역을 끌어 이동하거나 모서리로 크기를 조절하세요. 빈 곳을 끌면 새 영역이 생깁니다."
    : "면의 일부에만 표시하려면 ‘부분 영역’을 선택하세요."
    : cropMode ? "모서리 네 점을 맞추거나 드래그로 범위를 그리세요. 휠로 확대하면 이미지가 틀 안에서 움직입니다."
    : perspectiveModeActive ? "네 점을 움직여 모양을 조절하세요. 휠로 작업 화면만 확대할 수 있습니다."
    : "휠로 크기를 조절하고 드래그로 영상을 움직이세요.";
  return <>
    <div className={styles.compactPreview}>
      {source && !isOpen && <div className={styles.thumbnail} role="img" aria-label="영상 배치 미리보기">
        {result(false)}
      </div>}
      {!isOpen && <p>{{ ACTUAL: "스캔", PROXY: "도형", BOTH: "스캔 + 도형" }[p.target]} · {modeLabel} · 불투명도 {Math.round(p.opacity * 100)}%</p>}
      <button type="button" onClick={open}>정밀 이미지 편집 열기</button>
    </div>
    <dialog ref={dialog} className={styles.dialog} aria-labelledby={`${id}-title`}
      onCancel={(event) => { event.preventDefault(); closeEditor(); }}>
      <header>
        <div><h2 id={`${id}-title`}>정밀 이미지 편집</h2><p>{sensor.name}{pixelUnits && ` · ${width} × ${height} px`}</p></div>
        {onRefresh && <VisionRefreshButton frame={serverFrame} onRefresh={onRefresh} disabled={exporting} />}
        <nav className={styles.tabs} aria-label="이미지 편집 항목">
          {[["PLACE", "적용면·배치"], ["CROP", "잘라내기"], ["PERSPECTIVE", "원근 보정"]].map(([value, label]) =>
            <button key={value} type="button" aria-pressed={tab === value} onClick={() => switchTab(value)}>{label}</button>)}
        </nav>
      </header>
      {isOpen && <div className={styles.workspace}>
        <section className={styles.previewPane} aria-label="이미지 편집 미리보기">
          <div className={styles.previewToolbar}>
            {cameraController && <div className={styles.layoutPicker} role="group" aria-label="미리보기 화면">
              {[["FLAT", "평면만"], ["SCENE", "3D만"], ["BOTH", "함께 보기"]].map(([value, label]) =>
                <button key={value} type="button" aria-pressed={layout === value} onClick={() => { setLayout(value); setResultOnly(false); }}>{label}</button>)}
            </div>}
            {showFlat && <label><input type="checkbox" checked={grid} onChange={(event) => setGrid(event.target.checked)} />격자</label>}
            {showFlat && !showResult && !placingFace && <div className={styles.zoomControls}>
              <button type="button" aria-label="이미지 축소" disabled={!source || magnification <= (viewMode ? 1 : .01)} onClick={() => zoomBy(.8)}>−</button>
              <span>{rounded(magnification * 100)}%</span>
              <button type="button" aria-label="이미지 확대" disabled={!source || magnification >= 100} onClick={() => zoomBy(1.25)}>+</button>
              {viewMode && <button type="button" onClick={resetView} disabled={view[2] === 1}>전체 보기</button>}
            </div>}
            {!placement && !showScene && <button type="button" onClick={() => setResultOnly(!resultOnly)}>
              {showResult ? "편집 화면" : "보정 결과 보기"}
            </button>}
          </div>
          <div className={styles.previewScroll} data-compare={showScene && showFlat}>
            {showFlat && !showResult && <div className={styles.previewPanel}>
              <div className={styles.panelTitle}><strong>{placingFace ? "적용면 정면" : cropMode ? "원본 이미지" : perspectiveModeActive ? sourceMode ? "원본 기준점" : "결과 모양" : "카메라 영상"}</strong>
                {placingFace && <span>{rounded(face.width * 100)} × {rounded(face.height * 100)} cm</span>}
              </div>
              {placingFace ? result(true) : (
            <div ref={preview} className={styles.previewSize}>
              {source ? <div ref={stage} className={styles.editStage} aria-label={sourceMode ? "원본 이미지 편집" : "정밀 변환 미리보기"}
                style={{ "--ratio": previewRatio, cursor: viewMode && view[2] < 1 ? "grab" : cropMode ? "crosshair" : perspectiveModeActive ? "default" : "move" }}
                onPointerDown={pointerDown} onPointerMove={pointerMove} onPointerUp={finishPointer} onPointerCancel={finishPointer} onLostPointerCapture={finishPointer}>
                {!sourceMode && <ProjectiveImage source={source} transform={transform} opacity={p.opacity} bounds={bounds} />}
                <svg className={styles.canvasOverlay} viewBox={viewBox} preserveAspectRatio="none" aria-hidden="true">
                <defs><clipPath id={`${id}-large`}><polygon points={polygon} /></clipPath></defs>
                {sourceMode && <>
                  <image href={source} width="1" height="1" preserveAspectRatio="none" opacity=".35" />
                  <image href={source} width="1" height="1" preserveAspectRatio="none" clipPath={`url(#${id}-large)`} />
                </>}
                {!sourceMode && <rect x="0" y="0" width="1" height="1" fill="none" stroke="#fff" strokeWidth=".003" />}
                {grid && <path d="M .25 0 V 1 M .5 0 V 1 M .75 0 V 1 M 0 .25 H 1 M 0 .5 H 1 M 0 .75 H 1" fill="none" stroke="#fff" strokeOpacity=".55" strokeWidth=".0015" />}
                {!sourceMode && <path d={`M ${p.pivotX + p.offsetX - .025} ${1 - p.pivotY - p.offsetY} h .05 M ${p.pivotX + p.offsetX} ${1 - p.pivotY - p.offsetY - .025} v .05`} stroke="#ffcc00" strokeWidth=".004" />}
                {viewMode && <polygon points={polygon} fill="none" stroke="#ffcc00" vectorEffect="non-scaling-stroke" strokeWidth="2" />}
                </svg>
                {viewMode && cornerPoints.map(([u, v], index) => <button type="button" key={index} data-corner={index} className={styles.cornerHandle}
                  hidden={u < bounds[0] - 1e-6 || v < bounds[1] - 1e-6 || u > bounds[0] + bounds[2] + 1e-6 || v > bounds[1] + bounds[3] + 1e-6}
                  aria-label={`${IMAGE_CORNERS[index]} ${cropMode ? "잘라내기" : "원근"} 기준점`} style={{ left: `${(u - bounds[0]) / bounds[2] * 100}%`, top: `${(1 - (v - bounds[1]) / bounds[3]) * 100}%` }}
                  onKeyDown={(event) => {
                    const delta = { ArrowLeft: [-step / 100, 0], ArrowRight: [step / 100, 0], ArrowUp: [0, step / 100], ArrowDown: [0, -step / 100] }[event.key];
                    const point = cropMode ? [u, v] : p.perspective[perspectiveMode][index];
                    if (delta) { event.preventDefault(); updateCorner(index, point.map((value, axis) => value + delta[axis])); }
                  }}>{index + 1}</button>)}
              </div> : <p>편집할 영상이 없습니다. 샘플이나 서버 영상을 불러오세요.</p>}
            </div>
              )}
            </div>}
            {showScene && <ProjectionScenePreview controller={cameraController} equipmentId={equipment.id}
              sensorId={sensor.id} projection={draft} onPick={placement && (face || p.kind === "THERMAL") ? change : null} />}
            {showResult && <div className={styles.previewPanel}>
                <div className={styles.panelTitle}><strong>{face ? "적용면 전체" : "보정 결과"}</strong><span>{modeLabel}</span></div>
                {result(false)}
              </div>}
          </div>
          <div className={styles.statusLine}>
            <p className={styles.hint}>{hint}</p>
            {face && <strong>{modeLabel} · {rounded(surface.width * 100)} × {rounded(surface.height * 100)} cm</strong>}
          </div>
          {perspectiveError && <p className={styles.error} role="alert">{perspectiveError}</p>}
        </section>
        <section ref={controls} className={styles.controls} aria-label="편집 설정">
          {placement && <ImagePlacementFields equipment={equipment} sensor={sensor} face={face} locked={regionLocked}
            imageRatio={pixelUnits ? width / height : sensor.aspectRatio} onLock={setRegionLocked} onChange={change} />}
          {cropMode && <fieldset><legend>자를 모양</legend>
            <div className={styles.fields}>
              <button type="button" aria-pressed={freeCrop} onClick={() => setFreeCrop(true)}>자유 사각형</button>
              <button type="button" aria-pressed={!freeCrop} onClick={() => {
                setFreeCrop(false);
                selectCrop({ cropX: p.cropX, cropY: p.cropY, cropWidth: p.cropWidth, cropHeight: p.cropHeight });
              }}>직사각형</button>
            </div>
            <p className={styles.hint}>{face && p.targetRegion ? "자른 모양을 유지하려면 배치에서 ‘자른 모양과 비율로 맞춤’을 선택하세요." : "선택한 영역을 전체에 맞춰 펼칩니다."}</p>
            <div className={styles.fields}>{[["x", "왼쪽 시작", sourceWidth - (pixelUnits ? 1 : .0001)], ["y", "위쪽 시작", sourceHeight - (pixelUnits ? 1 : .0001)], ["width", "사용 너비", sourceWidth - crop.x], ["height", "사용 높이", sourceHeight - crop.y]].map(([key, label, max]) => <PrecisionField key={key} label={label} unit={pixelUnits ? "px" : "%"} value={crop[key]} step={step} min={["width", "height"].includes(key) ? (pixelUnits ? 1 : .0001) : 0} max={max} onChange={(value) => cropChange(key, value)} />)}</div>
            <button type="button" onClick={() => { resetView(); selectCrop({ cropX: 0, cropY: 0, cropWidth: 1, cropHeight: 1 }); }}>원본 전체 사용</button>
          </fieldset>}
          {perspectiveModeActive && <>
            <fieldset><legend>보정할 모양</legend>
              <div className={styles.fields}>
                <button type="button" aria-pressed={sourceMode} onClick={() => switchPerspective("source")}>원본 네 점</button>
                <button type="button" aria-pressed={!sourceMode} onClick={() => switchPerspective("target")}>결과 네 점</button>
              </div>
              <p className={styles.hint}>{sourceMode ? "잘라낸 이미지에서 바로잡을 물체의 네 모서리를 지정하세요." : "결과의 네 모서리를 원하는 모양으로 옮기세요. 영역 밖은 잘립니다."}</p>
              <button type="button" onClick={() => { updatePerspective({ enabled: true, target: UNIT_QUAD }); switchPerspective("target"); }}>직사각형으로 펴기</button>
              <button type="button" onClick={() => { resetView(); change({ perspective: DEFAULT_PERSPECTIVE }); }}>원근 보정 초기화</button>
            </fieldset>
            <details><summary>기준점 좌표</summary>
              <p className={styles.hint}>왼쪽 위를 기준으로 오른쪽과 아래쪽으로 측정합니다.</p>
            {IMAGE_CORNERS.map((label, index) => <fieldset key={`${perspectiveMode}-${index}`}><legend>{index + 1}. {label}</legend><div className={styles.fields}>
              {["X", "Y"].map((axis, coordinate) => <PrecisionField key={axis} label={`${label} ${axis}`} unit="%" step={step} min={perspectiveMode === "source" ? 0 : -200} max={perspectiveMode === "source" ? 100 : 300}
                value={(coordinate === 0 ? p.perspective[perspectiveMode][index][0] : 1 - p.perspective[perspectiveMode][index][1]) * 100}
                onChange={(value) => updateCorner(index, p.perspective[perspectiveMode][index].map((v, i) => i === coordinate ? (coordinate === 0 ? value / 100 : 1 - value / 100) : v))} />)}
            </div></fieldset>)}
            </details>
          </>}
          <fieldset><legend>영상 불투명도</legend>
            <label className={styles.opacity}><input aria-label="영상 불투명도" type="range" min="0" max="100" step="1" value={Math.round(p.opacity * 100)}
              onChange={(event) => change({ opacity: Number(event.target.value) / 100 }, true, event.timeStamp)} />
              <output>{Math.round(p.opacity * 100)}%</output></label>
          </fieldset>
          <details className={styles.advanced}>
            <summary>세부 설정</summary>
            {face && <NumericField label="영상 겹침 순서" displayPrecision={0} min={0} step={1} value={p.layerOrder}
              onChange={(value) => change({ layerOrder: value })} />}
            <label className={styles.stepSelector}>미세 조정 간격 <select value={step} onChange={(event) => setStep(Number(event.target.value))}>
              {[.01, .1, 1, 10].map((value) => <option key={value} value={value}>{value}</option>)}</select></label>
            <details><summary>영역 안에서 크기·회전·반전</summary>
            <fieldset><legend>크기·비율</legend><label className={styles.check}><input type="checkbox" checked={locked} onChange={(event) => setLocked(event.target.checked)} />현재 가로·세로 비율 유지</label>
              <div className={styles.fields}>{field("scaleX", "가로 크기", "%", 100, 1, 10000)}{field("scaleY", "세로 크기", "%", 100, 1, 10000)}{field("zoom", "전체 확대·축소", "%", 100, 1, 10000)}</div>
              <div className={styles.buttons}><button type="button" disabled={!pixelUnits} onClick={() => fit("contain")}>비율 유지·맞춤</button><button type="button" disabled={!pixelUnits} onClick={() => fit("cover")}>비율 유지·채움</button><button type="button" onClick={() => change({ scaleX: 1, scaleY: 1, zoom: 1, offsetX: 0, offsetY: 0, rotation: 0, pivotX: .5, pivotY: .5 })}>영역에 맞춤</button></div>
            </fieldset>
            <fieldset><legend>이동·회전</legend><div className={styles.fields}>{field("offsetX", "좌우 이동")}{field("offsetY", "상하 이동")}{field("rotation", "영상 회전", "°", 1, -3600, 3600)}</div>
              <div className={styles.buttons}><button type="button" onClick={() => change({ rotation: p.rotation - 90 })}>−90°</button><button type="button" onClick={() => change({ rotation: p.rotation + 90 })}>+90°</button><button type="button" onClick={() => change({ offsetX: 0, offsetY: 0 })}>이동 초기화</button></div>
              <p className={styles.hint}>이동은 적용 영역 기준입니다. 양수는 오른쪽·위쪽, 회전은 반시계 방향입니다.</p>
            </fieldset>
            <fieldset><legend>반전</legend><div className={styles.buttons}><button type="button" aria-pressed={p.flipX} onClick={() => change({ flipX: !p.flipX })}>좌우 반전</button><button type="button" aria-pressed={p.flipY} onClick={() => change({ flipY: !p.flipY })}>상하 반전</button></div></fieldset>
            </details>
            <details><summary>회전·크기 기준점</summary>
            <div className={styles.anchorGrid}>{[1, .5, 0].flatMap((v, row) => [0, .5, 1].map((u, column) => <button type="button" key={`${u}-${v}`} aria-label={`기준점 ${["위", "중간", "아래"][row]} ${["왼쪽", "가운데", "오른쪽"][column]}`} aria-pressed={p.pivotX === u && p.pivotY === v} onClick={() => change({ pivotX: u, pivotY: v })}>＋</button>))}</div>
            <div className={styles.fields}>{field("pivotX", "기준점 X", "%", 100, 0, 100)}{field("pivotY", "기준점 Y", "%", 100, 0, 100)}</div>
            </details>
            <button type="button" onClick={() => onExport(sensor)}>편집 설정 내보내기 (JSON)</button>
          </details>
        </section>
      </div>}
      {exportError && <p role="alert" className={styles.error}>{exportError}</p>}
      <footer>
        <div className={styles.buttons}>
          <button type="button" onClick={undo} disabled={!history.past.length}>되돌리기</button>
          <button type="button" onClick={redo} disabled={!history.future.length}>다시 실행</button>
          <button type="button" onClick={() => { resetView(); change({ ...DEFAULT_IMAGE_TRANSFORM, opacity: 1, targetRegion: null }); }}>편집 초기화</button>
        </div>
        <div className={styles.buttons}>
          <button type="button" disabled={!source || exporting} onClick={saveImage}>
            {exporting ? "이미지 생성 중…" : "보정 이미지 저장 (PNG)"}
          </button>
          <button type="button" onClick={closeEditor}>취소</button>
          <button className={styles.primary} type="button" onClick={apply}>적용</button>
        </div>
      </footer>
    </dialog>
  </>;
}
