import { useEffect, useState, useSyncExternalStore } from "react";
import styles from "./ViewerLoadingScreen.module.css";

export default function ViewerLoadingScreen({ loading, projectName, projectLoading = false, onDismiss }) {
  const progress = useSyncExternalStore(loading.subscribe, loading.read, loading.read);
  const detail = projectLoading ? "프로젝트 화면을 준비하고 있습니다." : "잠시만 기다려 주세요.";
  const [dismissed, setDismissed] = useState(null);
  useEffect(() => {
    if (progress !== 100) return;
    // Paint the completed bar once without delaying the actual world snapshot.
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => setDismissed(loading));
    });
    return () => cancelAnimationFrame(frame);
  }, [loading, progress]);
  useEffect(() => {
    if (dismissed === loading) onDismiss?.();
  }, [dismissed, loading, onDismiss]);
  if (dismissed === loading) return null;

  return <div className={styles.backdrop} role="status" aria-live="polite" aria-busy="true">
    <div className={styles.panel} data-viewer-popup>
      {projectName && <p className={styles.project}>{projectName}</p>}
      <h1>관제 화면 준비 중</h1>
      <p className={styles.detail}>{detail}</p>
      <div className={styles.track} role="progressbar" aria-label={detail}
        aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress}>
        <span className={styles.determinate} style={{ width: `${progress}%` }} />
      </div>
    </div>
  </div>;
}
