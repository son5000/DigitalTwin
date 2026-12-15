import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { dismissSaveFailure, getSaveFailure, SHOW_SAVE_FAILURE_DETAILS, subscribeSaveFailure } from "./projectSaveDiagnostics.js";
import styles from "./ProjectSaveFailureDialog.module.css";

function bytes(value) {
  const exact = `${value.toLocaleString("ko-KR")}바이트`;
  return value % (1024 ** 3) === 0 ? `${value / (1024 ** 3)}GiB (${exact})` : exact;
}

function FailureDialog({ report }) {
  const ref = useRef(null);
  const [notice, setNotice] = useState("");
  const log = JSON.stringify(report, null, 2);
  const confirmedRevision = report.checkpoint?.confirmedRevision ?? report.confirmedDraftRevision;
  const tooLarge = report.status === 413;
  const memberLimit = report.zipMemberLimit;
  const largest = memberLimit?.largestAttachment;
  useEffect(() => {
    const dialog = ref.current, trigger = document.activeElement;
    dialog.showModal();
    return () => { dialog.close(); if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus(); };
  }, []);
  function download() {
    const url = URL.createObjectURL(new Blob([log], { type: "application/json" }));
    const link = document.createElement("a"); link.href = url; link.download = `project-save-failure-${report.id}.json`; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return <dialog ref={ref} className={styles.dialog} aria-labelledby="save-failure-title" aria-describedby="save-failure-summary"
    onCancel={(event) => { event.preventDefault(); dismissSaveFailure(); }}>
    <h2 id="save-failure-title">{memberLimit ? "압축파일 안의 개별 파일이 허용 크기를 초과했습니다 (HTTP 422)"
      : tooLarge ? "전송 용량을 초과했습니다 (HTTP 413)" : "서버 저장 결과를 확인하지 못했습니다"}</h2>
    <div id="save-failure-summary" role="alert"><p>{report.message}</p><p>{report.temporary ? "현재 탭에 임시 보관 중입니다. 새로고침하거나 탭을 닫기 전에 다시 저장하거나 압축파일로 내보내 주세요." : report.localSaved ? "브라우저 저장본은 유지됩니다." : "로컬 저장 상태도 확인해 주세요."} {confirmedRevision != null ? `서버 초안 버전 ${confirmedRevision}까지 확인됐습니다.` : "서버 저장 완료로 처리하지 않았습니다."}</p></div>
    <dl>
      {(tooLarge || memberLimit) && <>
        {report.fileBytes != null && <><dt>전송 파일</dt><dd>{bytes(report.fileBytes)}</dd></>}
        {memberLimit && <><dt>개별 파일 한도</dt><dd>{memberLimit.maxMemberBytes ? bytes(memberLimit.maxMemberBytes) : "서버에서 제공하지 않음"}</dd></>}
        {largest && <><dt>가장 큰 첨부 파일</dt><dd>{largest.path} · {bytes(largest.bytes)}</dd></>}
        {report.limits?.allowedBytes && <><dt>서버 허용량</dt><dd>{bytes(report.limits.allowedBytes)}</dd></>}
        {report.limits?.maxFileBytes && <><dt>파일 한도</dt><dd>{bytes(report.limits.maxFileBytes)}</dd></>}
        {report.limits?.maxRequestBytes && <><dt>전체 요청 한도</dt><dd>{bytes(report.limits.maxRequestBytes)}</dd></>}
        <dt>서버 요청 ID</dt><dd>{report.requestId || "서버에서 제공하지 않음"}</dd>
        {report.clientRequestId && <><dt>전송 요청 ID</dt><dd>{report.clientRequestId}</dd></>}
      </>}
      <dt>실패 단계</dt><dd>{report.stage}</dd><dt>발생 시각</dt><dd>{new Date(report.occurredAt).toLocaleString("ko-KR")}</dd><dt>진단 ID</dt><dd>{report.id}</dd>
    </dl>
    <p>{report.hint}</p>{!memberLimit && <p>로그를 보관한 뒤 프로젝트의 저장 버튼으로 다시 시도하거나 서버본을 확인하세요.</p>}
    {SHOW_SAVE_FAILURE_DETAILS && <details open><summary>상세 진단 로그</summary><pre tabIndex={0} aria-label="서버 저장 상세 진단 로그">{log}</pre></details>}
    <p className={styles.notice} role="status">{notice || report.logStorageNotice || "최근 실패 로그 최대 10건은 이 탭의 sessionStorage에 보관됩니다. 콘솔: [PROJECT_SAVE_FAILURE]"}</p>
    <div className={styles.actions}><button type="button" onClick={async () => { try { await navigator.clipboard.writeText(log); setNotice("진단 로그를 복사했습니다."); } catch { setNotice("복사하지 못했습니다. 로그 다운로드를 이용하세요."); } }}>로그 복사</button><button type="button" onClick={download}>로그 다운로드</button><button type="button" autoFocus onClick={dismissSaveFailure}>확인</button></div>
  </dialog>;
}
export default function ProjectSaveFailureDialog() {
  const report = useSyncExternalStore(subscribeSaveFailure, getSaveFailure, () => null);
  return report && SHOW_SAVE_FAILURE_DETAILS ? <FailureDialog key={report.id} report={report} /> : null;
}
