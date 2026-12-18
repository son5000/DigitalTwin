import { useEffect, useRef } from "react";
import { navigateTo } from "@/features/customAssets/core/customAssetNavigation";
import styles from "./ProjectSaveFailureDialog.module.css";

export default function ProjectOpenFailure({ error, onRetry }) {
  const ref = useRef(null);
  const storage = error.code === "ASSET_STORAGE" || error.name === "QuotaExceededError";
  const unreadable = error.name === "NotReadableError";
  const network = error.requestInfo?.failureType === "NETWORK" ||
    (error.name === "TypeError" && /failed to fetch|networkerror|load failed/i.test(error.message));
  const back = () => navigateTo("/projects");
  useEffect(() => {
    const dialog = ref.current;
    dialog.showModal();
    return () => dialog.close();
  }, []);

  return <dialog ref={ref} className={styles.dialog} role="alertdialog"
    aria-labelledby="project-open-title" aria-describedby="project-open-reason"
    onCancel={(event) => { event.preventDefault(); back(); }}>
    <h2 id="project-open-title">{storage ? "프로젝트를 처리할 임시 공간이 부족할 수 있습니다" : "프로젝트를 열지 못했습니다"}</h2>
    <p id="project-open-reason">{storage || unreadable
      ? "다른 탭의 작업을 저장하고 사용하지 않는 탭을 닫아 주세요. 문제가 계속되면 PC의 저장 공간(Windows의 경우 보통 C 드라이브)을 확보한 뒤 다시 시도해 주세요."
      : network ? "서버에서 프로젝트를 불러오지 못했습니다. 네트워크 상태를 확인한 뒤 다시 시도해 주세요."
        : error.message || "잠시 후 다시 시도해 주세요."}</p>
    <div className={styles.actions}>
      <button type="button" onClick={back}>프로젝트 목록</button>
      <button type="button" onClick={onRetry}>다시 시도</button>
    </div>
  </dialog>;
}
