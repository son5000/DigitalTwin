import { useEffect, useRef } from "react";
import styles from "./ProjectsPage.module.css";

export default function ProjectDeleteDialog({ name, serverDelete, serverCopy = false, busy, error, onCancel, onConfirm }) {
  const dialogRef = useRef(null);
  const cancelRef = useRef(null);
  useEffect(() => {
    const dialog = dialogRef.current;
    const trigger = document.activeElement;
    dialog.showModal();
    cancelRef.current?.focus();
    return () => {
      dialog.close();
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus();
    };
  }, []);
  return <dialog ref={dialogRef} className={styles.deleteDialog} aria-labelledby="project-delete-title" aria-describedby="project-delete-description"
    onCancel={(event) => { event.preventDefault(); if (!busy) onCancel(); }}>
    <h2 id="project-delete-title">{serverDelete ? "프로젝트를 삭제할까요?" : "목록에서 제거할까요?"}</h2>
    <p id="project-delete-description"><strong>{name}</strong>{serverDelete
      ? "의 서버 저장본과 이 브라우저의 사본을 삭제합니다. 관제 화면도 더 이상 열 수 없습니다."
      : serverCopy ? "의 사본만 삭제합니다. 서버 저장본은 유지됩니다." : "의 구성을 이 브라우저에서 삭제합니다."} 이 작업은 되돌릴 수 없습니다.</p>
    {error && <p className={styles.deleteError} role="alert">{error}</p>}
    <div className={styles.deleteActions}>
      <button ref={cancelRef} type="button" disabled={busy} onClick={onCancel}>취소</button>
      <button type="button" className={styles.dangerConfirm} disabled={busy} onClick={onConfirm}>{busy ? "삭제 중…" : serverDelete ? "삭제" : "목록에서 제거"}</button>
    </div>
  </dialog>;
}
