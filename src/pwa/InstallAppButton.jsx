import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { getInstallState, requestAppInstall, subscribeInstall } from "./pwa.js";
import styles from "./InstallAppButton.module.css";

function InstallHelp({ onClose }) {
  const ref = useRef(null);
  useEffect(() => {
    const dialog = ref.current, trigger = document.activeElement;
    dialog.showModal();
    return () => { dialog.close(); if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus(); };
  }, []);
  return <dialog ref={ref} className={styles.dialog} aria-labelledby="install-app-title" onCancel={onClose}>
    <img src="/icons/check-guard-v3-192.png" alt="" width="64" height="64" />
    <h2 id="install-app-title">checkD 앱 설치</h2>
    <p>바탕화면이나 홈 화면에서 디지털트윈을 바로 실행하세요.</p>
    <ul><li><strong>Chrome·Edge</strong>: 주소창의 설치 아이콘 또는 브라우저 메뉴의 앱 설치를 선택하세요.</li>
      <li><strong>iPhone·iPad</strong>: 공유 메뉴에서 ‘홈 화면에 추가’를 선택하세요.</li>
      <li><strong>Mac Safari</strong>: 파일 메뉴에서 ‘Dock에 추가’를 선택하세요.</li></ul>
    <p className={styles.note}>설치 메뉴가 없다면 지원하는 최신 브라우저로 열어 주세요. 실시간 관제에는 인터넷 연결이 필요합니다.</p>
    <button type="button" className={styles.button} onClick={onClose} autoFocus>닫기</button>
  </dialog>;
}

export default function InstallAppButton() {
  const { available, installed } = useSyncExternalStore(subscribeInstall, getInstallState, getInstallState);
  const [helpOpen, setHelpOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  async function install() {
    if (!available) { setHelpOpen(true); return; }
    setBusy(true);
    try { if (await requestAppInstall() === "unavailable") setHelpOpen(true); }
    catch { setHelpOpen(true); }
    finally { setBusy(false); }
  }
  if (installed || import.meta.env.MODE === "desktop") return null;
  return <><button type="button" className={styles.button} disabled={busy} onClick={install}>
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 3v12m-4-4 4 4 4-4M5 16v5h14v-5" /></svg>
    {busy ? "설치 확인 중…" : "앱 설치"}</button>{helpOpen && <InstallHelp onClose={() => setHelpOpen(false)} />}</>;
}
