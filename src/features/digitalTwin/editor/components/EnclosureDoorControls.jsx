import { useContext, useEffect, useId, useRef, useState } from "react";
import { getEnclosure, getEnclosureDoorControlEntries, getEnclosureDoorEntries } from "../model/equipmentEnclosure";
import { ViewerOverlayContext } from "./viewerOverlayContext";
import { ChevronDownIcon } from "@/components/icons/actionIcons";
import ViewerPanelCloseButton from "./ViewerPanelCloseButton.jsx";
import styles from "./EnclosureDoorControls.module.css";
import ViewerOverlaySlot from "./ViewerOverlaySlot";

export default function EnclosureDoorControls({ equipment, onToggle }) {
  const viewer = useContext(ViewerOverlayContext);
  const c = getEnclosure(equipment);
  if (!c.enabled || !c.interactive || !(c.doorCount || c.rear.doorCount)) return null;
  if (viewer) return <ViewerDoorControls key={equipment.id} doors={getEnclosureDoorEntries(equipment)} onToggle={onToggle} />;
  const doors = getEnclosureDoorControlEntries(equipment);
  return <ViewerOverlaySlot name="controls"><div className={styles.controls} data-viewer-control="doors" data-viewer-actions data-single={doors.length === 1} data-camera-safe-ui role="group" aria-label="캐비넷 문 표시">
    {doors.map((door) => {
      const action = door.open ? "닫기" : "열기";
      const location = door.label.replace(" · ", " ").replace("왼쪽부터 ", "").replace(/ 문$/, "");
      return <button type="button" key={door.id} aria-label={`${door.label} ${action}${door.partial ? " · 일부 열림" : door.open && door.hideWhenOpen ? " · 숨김" : ""}`} aria-pressed={door.partial ? "mixed" : door.open} onClick={() => onToggle(door.index, !door.open, door.side)}>
        <span>{door.grouped ? `${door.label} ${action}` : doors.length === 1 ? `문 ${action}` : `${location} ${action}`}</span>
        {door.partial && <small>일부 열림</small>}
      </button>;
    })}
  </div></ViewerOverlaySlot>;
}

function ViewerDoorControls({ doors, onToggle }) {
  const shouldOpenAll = doors.filter((door) => door.open).length <= doors.length / 2;
  const [advanced, setAdvanced] = useState(false);
  const id = useId();
  const root = useRef(null);
  const trigger = useRef(null);
  const multiple = doors.length > 1;
  useEffect(() => {
    if (!advanced) return;
    const dismiss = (event) => {
      if (!root.current?.contains(event.target)) setAdvanced(false);
    };
    document.addEventListener("pointerdown", dismiss, true);
    return () => document.removeEventListener("pointerdown", dismiss, true);
  }, [advanced]);
  function close() {
    setAdvanced(false);
    trigger.current?.focus();
  }
  return <ViewerOverlaySlot name="controls"><div ref={root} className={styles.viewerDoors} data-viewer-control="doors" data-camera-safe-ui role="group" aria-label="설비 문 제어"
    onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setAdvanced(false); }}
    onKeyDown={(event) => { if (advanced && event.key === "Escape") { event.stopPropagation(); close(); } }}>
    <div className={styles.split}>
      <button type="button" onClick={() => onToggle(null, shouldOpenAll, "ALL")}>
        {shouldOpenAll ? "문 열림" : "문 닫힘"}
      </button>
      {multiple && <button ref={trigger} type="button" aria-label="문별 조작" aria-expanded={advanced}
        aria-controls={advanced ? id : undefined} onClick={() => setAdvanced((open) => !open)}>
        <ChevronDownIcon size={16} />
        {!advanced && <span className={styles.hint} data-viewer-popup aria-hidden="true">문별 조작</span>}
      </button>}
    </div>
    {multiple && advanced && <section id={id} className={styles.doorPanel} aria-label="문별 조작">
      <header><strong>개별 문 제어</strong><ViewerPanelCloseButton panel="개별 문 제어" onClose={close} compact /></header>
      {doors.map((door) => <div className={styles.doorRow} key={door.id}>
        <span>{door.label}</span><small>{door.open ? "열림" : "닫힘"}</small>
        <button type="button" aria-label={`${door.label} ${door.open ? "닫기" : "열기"}`} onClick={() => onToggle(door.index, !door.open, door.side)}>{door.open ? "닫기" : "열기"}</button>
      </div>)}
    </section>}
  </div></ViewerOverlaySlot>;
}
