import { useEffect, useRef, useState } from "react";
import { isVisionSampleUrl, VISION_SAMPLE_CATALOG_PATH } from "../model/visionSamples.js";
import styles from "./MonitoringSettingsPanel.module.css";

export default function VisionSamplePicker({ sample, onApply, onClear }) {
  const [catalog, setCatalog] = useState({ items: [], loading: true, error: "" });
  const [revision, setRevision] = useState(0);
  const [choice, setChoice] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const requestRef = useRef(null);
  useEffect(() => {
    const request = new AbortController();
    async function read() {
      try {
        const response = await fetch(`${import.meta.env.BASE_URL}${VISION_SAMPLE_CATALOG_PATH}`, { signal: request.signal, cache: "no-store" });
        if (!response.ok) throw new Error();
        const items = await response.json();
        if (!Array.isArray(items) || items.some((item) => !item || typeof item.name !== "string" || !isVisionSampleUrl(item.url))) throw new Error();
        if (!request.signal.aborted) setCatalog({ items, loading: false, error: "" });
      } catch {
        if (!request.signal.aborted) setCatalog((current) => ({ ...current, loading: false, error: "샘플 목록을 불러오지 못했습니다. 목록을 새로고침하세요." }));
      }
    }
    void read();
    return () => request.abort();
  }, [revision]);
  useEffect(() => () => requestRef.current?.abort(), []);
  const selected = catalog.items.find((item) => item.url === choice)
    ?? catalog.items.find((item) => item.url === sample?.url) ?? catalog.items[0];
  function refresh() {
    setCatalog((current) => ({ ...current, loading: true, error: "" }));
    setRevision((current) => current + 1);
  }
  async function apply() {
    if (!selected) return;
    requestRef.current?.abort();
    const request = new AbortController(); requestRef.current = request;
    setBusy(true); setMessage(""); setError("");
    try {
      const response = await fetch(selected.url, { signal: request.signal, cache: "no-store" });
      if (!response.ok) throw new Error();
      const bitmap = await createImageBitmap(await response.blob());
      const width = bitmap.width, height = bitmap.height; bitmap.close();
      if (request.signal.aborted) return;
      onApply({ enabled: true, url: selected.url, width, height, loadedAt: new Date().toISOString() });
      setMessage(`${selected.name}을 불러왔습니다.`);
    } catch {
      if (!request.signal.aborted) setError("샘플 이미지를 불러오지 못했습니다. 파일을 확인하거나 다른 이미지를 선택하세요.");
    } finally { if (!request.signal.aborted) setBusy(false); }
  }
  return <div className={styles.sampleSource}>
    <label className={styles.field}><span>샘플 이미지</span>
      <select aria-label="샘플 이미지" value={selected?.url ?? ""} disabled={busy || catalog.loading || !catalog.items.length} onChange={(event) => { setChoice(event.target.value); setMessage(""); setError(""); }}>
        {!catalog.items.length && <option value="">{catalog.loading ? "목록 불러오는 중…" : "등록된 샘플 없음"}</option>}
        {catalog.items.map((item) => <option key={item.url} value={item.url}>{item.name}</option>)}
      </select>
    </label>
    <div className={styles.actionRow}>
      <button type="button" disabled={busy || catalog.loading || !selected} onClick={apply}>{busy ? "샘플 불러오는 중…" : "샘플 불러오기"}</button>
      <button type="button" disabled={busy || catalog.loading} onClick={refresh}>{catalog.loading ? "목록 확인 중…" : "목록 새로고침"}</button>
    </div>
    {sample && <>
      <p className={styles.help}>적용 중 · {sample.url.split("/").at(-1)} · {sample.width} × {sample.height}px · 실시간 수신 아님</p>
      <button type="button" disabled={busy} onClick={() => { onClear(); setMessage("샘플을 해제했습니다."); setError(""); }}>샘플 해제</button>
      {!catalog.loading && !catalog.error && !catalog.items.some((item) => item.url === sample.url) && <p className={styles.help}>현재 적용된 샘플이 목록에 없습니다. 다른 이미지를 선택하세요.</p>}
    </>}
    {!sample && !catalog.loading && !catalog.error && <p className={styles.help}>{catalog.items.length ? "샘플을 선택해 이 카메라의 이미지 배치를 확인하세요." : "등록된 샘플 이미지가 없습니다."}</p>}
    {catalog.error && <p className={styles.help} role="alert">{catalog.error}</p>}
    {error && <p className={styles.help} role="alert">{error}</p>}
    {message && <p className={styles.help} role="status">{message}</p>}
  </div>;
}
