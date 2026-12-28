import { useCallback, useEffect, useRef, useState } from "react";
import styles from "./DesktopServerSettings.module.css";
import { createDesktopServerConfig, readDesktopServerAddress } from "./desktopServerAddress";

const labels = { checking: "연결 확인 중", connected: "연결됨", disconnected: "연결 끊김", unconfigured: "서버 미설정", error: "응답 오류" };

async function checkConnection(config, signal) {
  const monitoring = config.VITE_MONITORING_API_BASE || "";
  const base = config.VITE_PROJECT_API_BASE || (monitoring.endsWith("/api/fe/v1")
    ? monitoring.slice(0, -"/api/fe/v1".length) + "/api/v1" : "");
  if (!base) return "unconfigured";
  try {
    const response = await fetch(base.replace(/\/+$/, "") + "/projects?limit=1", {
      cache: "no-store", signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]),
    });
    if (!response.ok) return "error";
    const body = await response.json();
    return Array.isArray(body?.data?.items) ? "connected" : "error";
  } catch { return "disconnected"; }
}

export default function DesktopServerSettings({ onConnected }) {
  const bridge = window.checkDDesktop;
  const [config, setConfig] = useState(null);
  const [draft, setDraft] = useState(null);
  const [state, setState] = useState("checking");
  const [test, setTest] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const isOpen = Boolean(draft);
  const dialogRef = useRef(null);
  const triggerRef = useRef(null);
  const previous = useRef("");
  const testController = useRef(null);

  useEffect(() => {
    if (!bridge) return;
    let active = true;
    bridge.getServerConfig().then((value) => { if (active) setConfig(value); })
      .catch(() => { if (active) setState("disconnected"); });
    return () => { active = false; };
  }, [bridge]);

  useEffect(() => {
    if (!config) return;
    const controller = new AbortController();
    let busy = false;
    async function refresh() {
      if (busy) return;
      busy = true;
      const next = await checkConnection(config, controller.signal);
      busy = false;
      if (controller.signal.aborted) return;
      setState(next);
      if (next === "connected" && previous.current !== "connected") onConnected?.();
      previous.current = next;
    }
    void refresh();
    const timer = setInterval(refresh, 10000);
    return () => { controller.abort(); clearInterval(timer); };
  }, [config, onConnected]);

  useEffect(() => {
    if (!isOpen) return;
    const dialog = dialogRef.current;
    const trigger = triggerRef.current;
    dialog.showModal();
    return () => { dialog.close(); trigger?.focus(); testController.current?.abort(); };
  }, [isOpen]);

  const close = useCallback(() => { setDraft(null); setTest(""); setError(""); }, []);
  if (!bridge) return null;
  async function testDraft() {
    let candidate;
    try { candidate = createDesktopServerConfig(draft); }
    catch (e) { setError(e.message); return; }
    testController.current?.abort();
    const controller = new AbortController();
    testController.current = controller;
    setTest("checking"); setError("");
    const result = await checkConnection(candidate, controller.signal);
    if (!controller.signal.aborted) setTest(result);
  }
  async function save(event) {
    event.preventDefault();
    setSaving(true); setError("");
    try {
      const saved = await bridge.saveServerConfig(createDesktopServerConfig(draft));
      setConfig(saved);
      // API modules read the desktop configuration when the page loads.
      window.location.reload();
    } catch (e) { setError(e.message || "설정을 저장하지 못했습니다."); }
    finally { setSaving(false); }
  }
  return <>
    <button ref={triggerRef} type="button" className={styles.trigger} disabled={!config}
      onClick={() => { setDraft(readDesktopServerAddress(config)); setTest(""); setError(""); }}>
      서버 설정 <span className={styles.status} data-state={state} role="status"><i />{labels[state]}</span>
    </button>
    {draft && <dialog ref={dialogRef} className={styles.dialog} aria-labelledby="desktop-server-title"
      onCancel={(event) => { event.preventDefault(); if (!saving) close(); }}>
      <h2 id="desktop-server-title">서버 연결 설정</h2>
      <p>기본 연결 주소는 이 PC의 127.0.0.1:18446입니다. 다른 서버를 쓰려면 IP 주소와 포트번호를 변경하세요.</p>
      <form onSubmit={save}>
        <div className={styles.addressFields}>
          <label>IP 주소
            <input type="text" value={draft.ip} placeholder="192.168.0.10" spellCheck={false}
              onChange={(event) => { testController.current?.abort(); setTest(""); setError(""); setDraft({ ...draft, ip: event.target.value }); }} />
          </label>
          <label>포트번호
            <input type="text" inputMode="numeric" value={draft.port} placeholder="5000"
              onChange={(event) => { testController.current?.abort(); setTest(""); setError(""); setDraft({ ...draft, port: event.target.value }); }} />
          </label>
        </div>
        {test && <p role="status" className={styles.status} data-state={test}><i />프로젝트 API · {labels[test]}</p>}
        {error && <p role="alert">{error}</p>}
        <div className={styles.actions}>
          <button type="button" onClick={testDraft} disabled={test === "checking"}>연결 확인</button>
          <button type="button" onClick={close} disabled={saving}>취소</button>
          <button type="submit" disabled={saving}>{saving ? "저장 중…" : "저장"}</button>
        </div>
      </form>
    </dialog>}
  </>;
}
