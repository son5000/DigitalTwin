import { useEffect, useRef, useState } from "react";
import { clampImageTransform, INITIAL_IMAGE_TRANSFORM, zoomImageAt } from "../model/imageViewportTransform.js";
import styles from "./VirtualCameraViewport.module.css";

export default function ZoomableImageViewport({ children, drawing = false, selecting = false }) {
  const frameRef = useRef(null);
  const transformRef = useRef(INITIAL_IMAGE_TRANSFORM);
  const panRef = useRef(null);
  const [transform, setTransform] = useState(INITIAL_IMAGE_TRANSFORM);
  const [panning, setPanning] = useState(false);
  const selectingRef = useRef(selecting);
  selectingRef.current = selecting;

  function apply(next) {
    transformRef.current = next;
    setTransform(next);
  }

  useEffect(() => {
    const frame = frameRef.current;
    if (!frame) return undefined;
    function wheel(event) {
      event.preventDefault();
      event.stopPropagation();
      if (selectingRef.current || panRef.current || !event.deltaY) return;
      const bounds = frame.getBoundingClientRect();
      const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? bounds.height : 1);
      const current = transformRef.current;
      const scale = current.scale * Math.exp(-Math.max(-120, Math.min(120, delta)) * .0025);
      apply(zoomImageAt(current, scale, event.clientX - bounds.left - bounds.width / 2,
        event.clientY - bounds.top - bounds.height / 2, bounds.width, bounds.height));
    }
    const observer = new ResizeObserver(() => {
      const bounds = frame.getBoundingClientRect();
      apply(clampImageTransform(transformRef.current, bounds.width, bounds.height));
    });
    frame.addEventListener("wheel", wheel, { passive: false });
    observer.observe(frame);
    return () => { frame.removeEventListener("wheel", wheel); observer.disconnect(); };
  }, []);

  function startPan(event) {
    if (drawing || event.button !== 0 || transformRef.current.scale <= 1 || event.target.closest("button")) return;
    event.preventDefault();
    panRef.current = { id: event.pointerId, clientX: event.clientX, clientY: event.clientY, ...transformRef.current };
    event.currentTarget.setPointerCapture(event.pointerId);
  }
  function movePan(event) {
    const pan = panRef.current;
    if (!pan || pan.id !== event.pointerId) return;
    const dx = event.clientX - pan.clientX, dy = event.clientY - pan.clientY;
    if (!panning && Math.hypot(dx, dy) < 3) return;
    setPanning(true);
    const bounds = event.currentTarget.getBoundingClientRect();
    apply(clampImageTransform({ scale: pan.scale, x: pan.x + dx, y: pan.y + dy }, bounds.width, bounds.height));
  }
  function endPan(event) {
    if (panRef.current?.id !== event.pointerId) return;
    panRef.current = null;
    setPanning(false);
  }
  return <div ref={frameRef} className={styles.imageFrame} data-zoomed={transform.scale > 1} data-panning={panning}
    data-drawing={drawing} onPointerDown={startPan} onPointerMove={movePan} onPointerUp={endPan}
    onPointerCancel={endPan} onLostPointerCapture={endPan}
    onDoubleClick={(event) => { if (!drawing && !event.target.closest("button")) apply(INITIAL_IMAGE_TRANSFORM); }}>
    <div className={styles.imageTransform} style={{ transform: `translate(${transform.x}px, ${transform.y}px) scale(${transform.scale})` }}>
      {children}
    </div>
  </div>;
}
