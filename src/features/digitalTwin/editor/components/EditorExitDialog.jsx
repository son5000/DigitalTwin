import { useEffect, useRef, useState } from "react";
import styles from "./EditorExitDialog.module.css";

export default function EditorExitDialog({ onCancel, onSave, onExport, onLeave }) {
  const ref = useRef(null);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => { const dialog = ref.current; dialog.showModal(); return () => dialog.close(); }, []);
  async function run(action) {
    if (busy) return;
    setBusy(true); setError("");
    try { await action(); } catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  }
  return <dialog ref={ref} className={styles.dialog} aria-labelledby="editor-exit-title"
    onCancel={(event) => { event.preventDefault(); if (!busy) onCancel(); }}>
    <h2 id="editor-exit-title">{confirm ? "저장하지 않고 돌아갈까요?" : "프로젝트 목록으로 돌아가기"}</h2>
    {confirm && <p>변경사항이 저장되지 않습니다.</p>}
    {error && <p role="alert">{error}</p>}
    <div className={styles.actions}>
      {confirm ? <>
        <button disabled={busy} onClick={() => setConfirm(false)}>취소</button>
        <button disabled={busy} onClick={() => run(onLeave)}>저장 없이 돌아가기</button>
      </> : <>
        <button disabled={busy} onClick={() => run(onSave)}>서버에 저장하고 돌아가기</button>
        <button disabled={busy} onClick={() => run(onExport)}>내보내고 돌아가기</button>
        <button disabled={busy} onClick={() => setConfirm(true)}>저장 없이 돌아가기</button>
        <button disabled={busy} onClick={onCancel}>계속 편집</button>
      </>}
    </div>
  </dialog>;
}
