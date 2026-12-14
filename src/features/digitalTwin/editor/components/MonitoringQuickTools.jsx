import { BellIcon } from "@/components/icons/actionIcons";
import styles from "./MonitoringRoiWorkspace.module.css";

export default function MonitoringQuickTools({ panel, thermalActive, alarms, readKey, disabled, onPanelChange, onThermalToggle }) {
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
  return <div className={styles.panelTools} data-viewer-actions role="group" aria-label="관측 도구">
    <button type="button" className={styles.quickTool} aria-expanded={panel === "AUDIO"} disabled={disabled} onClick={() => onPanelChange(panel === "AUDIO" ? null : "AUDIO")} title="위치 또는 ROI의 초음파 데이터"><span>초음파</span></button>
    <button type="button" className={styles.quickTool} aria-pressed={thermalActive} aria-expanded={panel === "THERMAL"} disabled={disabled} onClick={onThermalToggle} title={thermalActive ? "열화상 끄기" : "열화상 켜기"}><span>열화상</span></button>
    <button type="button" className={styles.quickTool} aria-expanded={panel === "ALARMS"} disabled={disabled} onClick={() => onPanelChange(panel === "ALARMS" ? null : "ALARMS")} aria-label={`알림, 읽지 않은 알림 ${alarmCount}건`} title={`읽지 않은 알림 ${alarmCount}건`}><BellIcon />{alarmCount > 0 && <small aria-hidden="true" className={styles.alarmCount}>{alarmCount > 99 ? "99+" : alarmCount}</small>}</button>
  </div>;
}
import { useEffect, useState } from "react";
