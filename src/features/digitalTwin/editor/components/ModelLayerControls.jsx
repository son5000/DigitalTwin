import { useContext, useLayoutEffect, useId, useRef, useState } from "react";
import { ViewerOverlayContext } from "./viewerOverlayContext";
import ViewerPanelCloseButton from "./ViewerPanelCloseButton.jsx";
import { CloseIcon, ChevronDownIcon } from "@/components/icons/actionIcons";
import styles from "./ModelLayerControls.module.css";
import ViewerOverlaySlot from "./ViewerOverlaySlot";
import { changeSceneOverlay, sceneOverlayVisible } from "../model/sceneOverlayVisibility.js";

export default function ModelLayerControls({ value = {}, onChange, hasScan, scanDefault = true, shapeDefault = true, shapeOpacity = 1, shapeLabel = "설비 외형", showSceneOverlays = false, overlayDefault = false }) {
  const viewer = useContext(ViewerOverlayContext);
  const [open, setOpen] = useState(false);
  const rootRef = useRef(null);
  const triggerRef = useRef(null);
  const panelRef = useRef(null);
  const closeRef = useRef(null);
  const id = useId();
  useLayoutEffect(() => {
    if (!open) return;
    closeRef.current?.focus();
    const align = () => {
      const anchor = rootRef.current?.getBoundingClientRect();
      const panel = panelRef.current;
      if (anchor && panel) panel.style.left = `${Math.max(12, Math.min(anchor.right - panel.offsetWidth, window.innerWidth - panel.offsetWidth - 12)) - anchor.left}px`;
    };
    align();
    const observer = new ResizeObserver(align);
    observer.observe(rootRef.current);
    window.addEventListener("resize", align);
    const dismiss = (event) => {
      if (!rootRef.current?.contains(event.target)) setOpen(false);
    };
    document.addEventListener("pointerdown", dismiss, true);
    return () => { document.removeEventListener("pointerdown", dismiss, true); window.removeEventListener("resize", align); observer.disconnect(); };
  }, [open]);
  function close() { setOpen(false); triggerRef.current?.focus(); }
  return <ViewerOverlaySlot name="controls"><div ref={rootRef} className={styles.controls} data-viewer-control="layers" data-camera-safe-ui onKeyDown={(event) => {
    if (event.key === "Escape" && open) { close(); event.stopPropagation(); }
  }}>
    <button ref={triggerRef} type="button" className={styles.trigger} aria-expanded={open} aria-controls={id}
      onClick={() => setOpen((value) => !value)}>설비 화면 구성<ChevronDownIcon size={16} /></button>
    {open && <section ref={panelRef} id={id} className={styles.popover} data-viewer-layer-panel role="dialog" aria-labelledby={`${id}-title`}>
    <header className={styles.header}><h3 id={`${id}-title`}>설비 화면 구성</h3>
      {viewer
        ? <ViewerPanelCloseButton ref={closeRef} panel="설비 화면 구성" onClose={close} compact />
        : <button ref={closeRef} type="button" className={styles.close} aria-label="설비 화면 구성 닫기" onClick={close}><CloseIcon size={16} /></button>}
    </header>
    <div className={styles.options}>
    {[["ACTUAL", "내부", hasScan, scanDefault, 1], ["PROXY", shapeLabel, true, shapeDefault, shapeOpacity]].map(([key, label, available, visible, opacity]) => available && <div key={key} className={styles.row}>
      <label><input type="checkbox" checked={value[key]?.visible ?? visible} onChange={(event) => onChange({ ...value, [key]: { ...value[key], visible: event.target.checked } })} />{label}</label>
      <label><span>불투명도 {Math.round((value[key]?.opacity ?? opacity) * 100)}%</span><input aria-label={`${label} 불투명도`} type="range" min="0" max="100" step="1" value={Math.round((value[key]?.opacity ?? opacity) * 100)} onChange={(event) => onChange({ ...value, [key]: { ...value[key], opacity: Number(event.target.value) / 100 } })} /></label>
    </div>)}
    {showSceneOverlays && <div className={styles.overlayOptions}>
      {[["SENSORS", "센서"], ["CAMERAS", "비전 카메라"], ["OBSERVATIONS", "관심 영역 · 이름표"]].map(([key, label]) => <label key={key}>
        <input type="checkbox" checked={sceneOverlayVisible(value, key, overlayDefault)} onChange={(event) => onChange(changeSceneOverlay(value, key, event.target.checked, overlayDefault))} />{label}
      </label>)}
    </div>}
    </div>
    </section>}
  </div></ViewerOverlaySlot>;
}
