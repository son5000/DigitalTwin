import styles from "./ViewerOperationsPage.module.css";

export default function OperationsStatus({ operations, onReload }) {
  const { mode, loading, saving, error, ready } = operations;
  return <div className={styles.operationsStatus} aria-live="polite">
    <p className={styles.storageNote}>{mode === "SERVER"
      ? "프로젝트의 서버 운영대장입니다. 보기 설정만 이 브라우저에 저장합니다."
      : "이 브라우저에만 저장되는 로컬 프로젝트 관리대장입니다. 다른 사용자와 공유되지 않습니다."}</p>
    {loading && <p role="status">운영 데이터를 불러오는 중입니다.</p>}
    {saving && <p role="status">저장 결과를 확인하는 중입니다.</p>}
    {error && <p role="alert" className={styles.notice}>{error}{!ready && (mode === "LOCAL" || operations.revision != null) && " 표시된 기록은 최신 상태가 아닐 수 있습니다."}</p>}
    <button type="button" onClick={onReload} disabled={loading || saving}>운영 데이터 다시 불러오기</button>
  </div>;
}
