import { startTransition, useEffect, useState } from "react";
import styles from "../DigitalTwinEditorPage.module.css";

export function EditorBrand({ projectName }) {
  return <div className={styles.brandIdentity} aria-label="Check Guard Digital Twin Spatial Editor">
    <div className={styles.brandMark} aria-hidden="true">
      <img className={styles.brandLogo} src="/portal/check-guard-logo.png" alt="" width="180" height="49" />
    </div>
    <div className={styles.brandCopy}><strong className={styles.projectTitle} title={projectName}>{projectName || "Digital Twin"}</strong></div>
  </div>;
}

function LoadingStatus({ children }) {
  return <div className={styles.loadingStatus} role="status">{children}</div>;
}

export function DeferredEditorWorld({ children }) {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    // Let the inspector and toolbar paint before mounting the renderer.
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => startTransition(() => setReady(true)));
    });
    return () => cancelAnimationFrame(frame);
  }, []);
  return ready ? children : <LoadingStatus>작업 화면을 준비하는 중입니다.</LoadingStatus>;
}

export default function EditorLoadingLayout({ projectName, message = "프로젝트를 불러오는 중입니다." }) {
  return <main className={styles.editor}>
    <header className={`${styles.header} ${styles.compactHeader}`}>
      <EditorBrand projectName={projectName} />
      <div className={styles.loadingActions} aria-hidden="true"><span /><span /><span /></div>
    </header>
    <div className={`${styles.workspace} ${styles.panelOpen}`}>
      <div className={styles.sceneArea}>
        <LoadingStatus>{message}</LoadingStatus>
        <div className={styles.loadingTools} aria-hidden="true"><span /><span /><span /><span /></div>
      </div>
      <div className={styles.floatingPanelHost} aria-hidden="true">
        <div className={styles.loadingPanel}><span /><span /><span /><span /><span /></div>
      </div>
      <footer className={styles.workspaceStatus} aria-hidden="true" />
    </div>
  </main>;
}
