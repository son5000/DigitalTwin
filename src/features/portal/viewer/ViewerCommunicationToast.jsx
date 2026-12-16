import { useEffect, useSyncExternalStore } from "react";
import { dismissCommunication, getCommunication, reportCommunicationError, subscribeCommunication } from "./viewerCommunication.js";
import styles from "./ViewerCommunicationToast.module.css";

export default function ViewerCommunicationToast() {
  const notice = useSyncExternalStore(subscribeCommunication, getCommunication, () => null);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(dismissCommunication, 9000);
    return () => clearTimeout(timer);
  }, [notice]);
  useEffect(() => {
    const onMediaError = (event) => {
      const target = event.target;
      if (["IMG", "VIDEO", "AUDIO"].includes(target?.tagName) && /^https?:/.test(target.currentSrc || target.src || "")) reportCommunicationError({}, { media: true });
    };
    window.addEventListener("error", onMediaError, true);
    return () => window.removeEventListener("error", onMediaError, true);
  }, []);
  return <div className={styles.host} aria-live="polite" aria-atomic="true">
    {notice && <div className={styles.toast} data-viewer-popup><span className={styles.icon} aria-hidden="true">!</span><p>{notice.message}</p><button type="button" data-viewer-action onClick={dismissCommunication} aria-label="통신 오류 알림 닫기">닫기</button></div>}
  </div>;
}
