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
    <span>새로고침하거나 탭을 닫으면 사라집니다. 에디터에서 저장해 주세요.</span>
  </aside> : null;
}
