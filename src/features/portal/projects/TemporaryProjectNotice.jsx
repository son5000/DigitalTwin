import { useSyncExternalStore } from "react";
import { activeSessionProject, getSessionProject, isTemporaryProject } from "./projectSession.js";
import styles from "./TemporaryProjectNotice.module.css";

const subscribe = (listener) => {
  window.addEventListener("project-session-changed", listener);
  return () => window.removeEventListener("project-session-changed", listener);
};
export default function TemporaryProjectNotice({ projectId }) {
  const temporary = useSyncExternalStore(subscribe,
    () => isTemporaryProject(projectId ? getSessionProject(projectId) : activeSessionProject()), () => false);
  return temporary ? <aside className={styles.notice} role="status">
    <strong>임시 프로젝트 · 서버 미저장</strong>
    <span>변경사항을 보관하려면 구성을 내보내거나 서버에 저장하세요.</span>
  </aside> : null;
}
