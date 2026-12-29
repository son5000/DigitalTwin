import { useEffect, useRef, useSyncExternalStore } from "react";
import { getNavigationGuard, subscribeToNavigationGuard } from "@/navigationGuard.js";
import styles from "./ProjectSaveProgressDialog.module.css";

function SaveDialog({ state }) {
  const ref = useRef(null);
  useEffect(() => {
    const dialog = ref.current, trigger = document.activeElement;
    dialog.showModal();
    return () => {
      dialog.close();
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus();
    };
  }, []);
  return <dialog ref={ref} className={styles.dialog} aria-labelledby="save-progress-title" aria-describedby="save-progress-help"
    onCancel={(event) => event.preventDefault()} onKeyDown={(event) => event.stopPropagation()}>
    <span className={styles.spinner} aria-hidden="true" />
    <h2 id="save-progress-title">{state.title || "프로젝트를 서버에 저장하고 있습니다"}</h2>
    <p className={styles.stage} role="status" aria-live="polite">{state.message}</p>
    <p id="save-progress-help">{state.help || "파일 크기와 네트워크 상태에 따라 시간이 걸릴 수 있습니다. 저장이 끝날 때까지 이 화면을 유지해 주세요."}</p>
    {state.navigationBlocked && <p className={styles.notice} role="alert">작업이 진행 중입니다. 완료 후 이동해 주세요.</p>}
  </dialog>;
}

export default function ProjectSaveProgressDialog() {
  const state = useSyncExternalStore(subscribeToNavigationGuard, getNavigationGuard, () => null);
  return state && !state.inlineProgress ? <SaveDialog state={state} /> : null;
}
