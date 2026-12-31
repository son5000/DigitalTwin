import { useEffect, useRef, useState } from "react";
import styles from "./DesktopAlarmPopup.module.css";

const timeFormat = new Intl.DateTimeFormat("ko-KR", {
  month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false,
});

export default function DesktopAlarmPopup({ url }) {
  const [alarms, setAlarms] = useState([]);
  const popup = useRef(null);
  const bridge = window.checkDDesktop;
  useEffect(() => bridge.onAlarms(setAlarms), [bridge]);
  const [path, query] = url.split("?");
  // The current viewer already has a persistent alarm panel and its own ACK action.
  const viewing = /^\/viewer\/?$/.test(path) ? new URLSearchParams(query).get("project") : null;
  const pending = alarms.filter((alarm) => alarm.projectId !== viewing);
  const visible = pending.length > 0;
  useEffect(() => {
    const panel = popup.current;
    if (!visible || !panel) return;
    panel.showPopover();
    return () => panel.hidePopover();
  }, [visible]);
  if (!visible) return null;
  return <aside ref={popup} className={styles.panel} popover="manual" aria-label="서버 알림">
    <header>
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" aria-hidden="true">
        <path d="M5 10a7 7 0 0 1 14 0v4l2 3H3l2-3zM10 20a2 2 0 0 0 4 0" />
      </svg>
      서버 알림 <span>{pending.length}건</span>
    </header>
    <ul aria-live="polite" aria-relevant="additions text">
      {pending.map((alarm) => {
        const { projectId, equipmentId, projectName, equipmentName, name, time, message } = alarm;
        const href = "/viewer?" + new URLSearchParams({ project: projectId, equipment: equipmentId });
        const dismiss = () => bridge.dismissAlarm(alarm.key);
        return <li key={alarm.key}>
          <div className={styles.info}>
            <strong data-danger={alarm.danger}>{alarm.danger ? "이상" : "요주의"}</strong>
            {Number.isFinite(Date.parse(time)) && <time dateTime={time}>{timeFormat.format(new Date(time))}</time>}
            <button type="button" aria-label={projectName + " 알림 닫기"} onClick={dismiss}>
              <svg width="18" height="18" viewBox="0 0 20 20" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="M4 4l12 12M4 16 16 4" /></svg>
            </button>
          </div>
          <h2>{projectName}</h2>
          <div className={styles.action}>
            <div>
              {[equipmentName !== projectName && equipmentName, name].filter(Boolean).join(" · ")}
              {message && message !== name && <p>{message}</p>}
            </div>
            <a href={href} target="_blank" rel="noopener" onClick={dismiss} aria-label={projectName + " 뷰어 열기"}>뷰어 열기</a>
          </div>
        </li>;
      })}
    </ul>
  </aside>;
}
