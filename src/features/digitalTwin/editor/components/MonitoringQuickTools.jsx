import { useEffect, useMemo, useRef, useState } from "react";
import { hasNewAlarm, pendingAlarms } from "../model/viewerAlarms.js";
import styles from "./MonitoringRoiWorkspace.module.css";

export default function MonitoringQuickTools({ panel, thermalActive, alarms, readKey, disabled, onPanelChange, onThermalToggle, deferAlert, onAlert }) {
  const previous = useRef(new Map());
  const { levels, severity } = useMemo(() => pendingAlarms(alarms), [alarms]);
  useEffect(() => {
    const shouldOpen = hasNewAlarm(previous.current, levels);
    previous.current = levels;
    // Still count incoming alarms while observing. Never replay a suppressed
    // panel switch after the operator closes a view or finishes editing.
    if (shouldOpen && !disabled && !deferAlert && panel !== "ALARMS") onAlert();
  }, [levels, disabled, deferAlert, onAlert, panel]);
  const [seen, setSeen] = useState(() => {
    try { return new Set(JSON.parse(localStorage.getItem(readKey) || "[]")); }
    catch { return new Set(); }
  });
  const unread = alarms.filter((alarm) => !alarm.acknowledgedAt && !seen.has(alarm.id));
  const alarmCount = panel === "ALARMS" ? 0 : unread.length;
  if (panel === "ALARMS" && unread.length) {
    const next = new Set(seen);
    for (const alarm of unread) next.add(alarm.id);
    setSeen(next);
  }
  useEffect(() => {
    if (seen.size) {
      try { localStorage.setItem(readKey, JSON.stringify([...seen])); } catch { /* Retain read state in memory. */ }
    }
  }, [readKey, seen]);
  return <div className={styles.panelTools} role="group" aria-label="관측 도구" data-pending-alarm={severity}>
    {onThermalToggle && <>
    <button type="button" className={styles.quickTool} aria-expanded={panel === "AUDIO"} disabled={disabled} onClick={() => onPanelChange(panel === "AUDIO" ? null : "AUDIO")} title="초음파 측정값과 소리 듣기"><span>초음파</span></button>
    <button type="button" className={styles.quickTool} aria-pressed={thermalActive} aria-expanded={panel === "THERMAL"} disabled={disabled} onClick={onThermalToggle} title={thermalActive ? "열화상 끄기" : "열화상 켜기"}><span>열화상</span></button>
    </>}
    <button type="button" className={styles.quickTool} aria-expanded={panel === "ALARMS"} disabled={disabled} onClick={() => onPanelChange(panel === "ALARMS" ? null : "ALARMS")} aria-label={`알림, 읽지 않은 알림 ${alarmCount}건`} title={`읽지 않은 알림 ${alarmCount}건`}><span>알림</span>{alarmCount > 0 && <small aria-hidden="true" className={styles.alarmCount}>{alarmCount > 99 ? "99+" : alarmCount}</small>}</button>
  </div>;
}
