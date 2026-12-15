import { useEffect, useRef } from "react";
import ProjectThumbnail from "./ProjectThumbnail";
import { getProjectDetails } from "./projectRepository";
import styles from "./ProjectsPage.module.css";

export default function ProjectImportDialog({ project, onEdit, onSave, onSkip }) {
  const ref = useRef(null);
  const { name, scope, thumbnail } = getProjectDetails(project);
  useEffect(() => {
    const dialog = ref.current;
    dialog.showModal();
    return () => dialog.close();
  }, []);

  return <dialog ref={ref} className={styles.importDialog} aria-labelledby="import-complete-title"
    aria-describedby="import-temporary-note" onCancel={(event) => { event.preventDefault(); onSkip(); }}>
    <h2 id="import-complete-title" tabIndex={-1} autoFocus>구성을 가져왔습니다</h2>
    <div className={styles.importSummary}>
      <ProjectThumbnail source={thumbnail} name={name} />
      <div><strong>{name}</strong><span>{scope}</span></div>
    </div>
    <p id="import-temporary-note">건너뛰면 목록에서 다시 열 수 있습니다. 저장 전에 새로고침하거나 탭을 닫으면 사라집니다.</p>
    <div className={styles.importActions}>
      <button type="button" onClick={onSkip}>건너뛰기</button>
      <button type="button" onClick={onSave}>서버에 저장</button>
      <button type="button" className={styles.createButton} onClick={onEdit}>편집하기</button>
    </div>
  </dialog>;
}
