import { createOperationsCommand, loadOperations, saveOperationsCommand } from "./operationsApi.js";
import { emptyOperations, ingestNotifications, operationsKey, readOperations, readStoredViewerPreferences, updateOperations, viewerPreferencesKey, writeViewerPreferences } from "./operationsModel.js";

function serverErrorMessage(error, action) {
  const { status, requestInfo } = error;
  if (status === 401) return "로그인이 필요합니다. 다시 로그인해 주세요.";
  if (status === 403) return action === "save" ? "운영 데이터를 수정할 권한이 없습니다." : "운영 데이터를 조회할 권한이 없습니다.";
  if (action === "save") {
    if (status === 400 || status === 422) return "저장하지 못했습니다. 입력한 내용을 확인해 주세요.";
    if (status === 404) return "저장할 항목을 찾을 수 없습니다. 운영 데이터를 다시 불러와 주세요.";
    if (status === 409 || status === 412) return "운영 데이터가 변경되었습니다. 최신 내용을 다시 불러와 주세요.";
    return "저장 여부를 확인하지 못했습니다. 다시 저장하기 전에 운영 데이터를 불러와 확인해 주세요.";
  }
  if (status === 404) return "운영대장 API에서 404가 반환되었습니다. API 경로 또는 서버 배포 상태를 확인해 주세요.";
  if (requestInfo?.failureType === "NETWORK") return "서버에 연결할 수 없습니다. 인터넷 연결을 확인한 후 다시 시도해 주세요.";
  return "운영 데이터를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.";
}

export function createOperationsStore({ projectId, serverProjectId, storage, events, api = { load: loadOperations, save: saveOperationsCommand } }) {
  const mode = serverProjectId ? "SERVER" : "LOCAL";
  let state = { data: emptyOperations(), revision: null, mode, ready: false, loading: false, saving: false, error: "" };
  const listeners = new Set();
  const emit = (patch) => { state = { ...state, ...patch }; listeners.forEach((listener) => listener()); };
  const localPreferences = () => readStoredViewerPreferences(storage, projectId);
  const preferencesOrEmpty = () => { try { return localPreferences(); } catch { return {}; } };
  state.data.preferences = preferencesOrEmpty();
  let controller;

  async function reload() {
    if (state.loading || state.saving) return false;
    controller = new AbortController();
    const signal = controller.signal;
    emit({ loading: true, error: "" });
    try {
      if (mode === "SERVER") {
        const result = await api.load(serverProjectId, signal);
        if (signal.aborted) return false;
        emit({ data: { ...result.data, preferences: preferencesOrEmpty() }, revision: result.revision, ready: true, loading: false });
      } else emit({ data: { ...readOperations(storage, projectId), preferences: localPreferences() }, ready: true, loading: false });
      return true;
    } catch (error) {
      if (!signal.aborted) emit({ loading: false, ready: false,
        error: mode === "SERVER" ? serverErrorMessage(error, "load") : `운영 데이터를 불러오지 못했습니다. ${error.message}` });
      return false;
    }
  }

  async function change(updater) {
    if (state.loading || state.saving) return false;
    let serverWrite = false;
    let writeSignal;
    try {
      const next = updater(state.data);
      if (next.preferences !== state.data.preferences) {
        if (Object.keys(state.data).some((key) => key !== "preferences" && next[key] !== state.data[key])) throw new Error("보기 설정은 운영 데이터와 별도로 저장하세요.");
        const preferences = writeViewerPreferences(storage, projectId, next.preferences);
        emit({ data: { ...state.data, preferences } });
        return state.data;
      }
      if (!state.ready) throw new Error("운영 데이터를 다시 불러온 후 저장하세요.");
      if (mode === "LOCAL") {
        const data = updateOperations(storage, projectId, (current) => updater({ ...current, preferences: state.data.preferences }));
        emit({ data, error: "" });
        return data;
      }
      const command = createOperationsCommand(state.data, next);
      controller = new AbortController();
      const signal = controller.signal;
      writeSignal = signal;
      serverWrite = true;
      emit({ saving: true, error: "" });
      const result = await api.save(serverProjectId, state.revision, command, signal);
      if (signal.aborted) return false;
      const data = { ...result.data, preferences: state.data.preferences };
      emit({ data, revision: result.revision, saving: false, error: "" });
      return data;
    } catch (error) {
      if (writeSignal?.aborted) return false;
      // A timeout may have committed. Read before another write; never retry blindly.
      const needsReload = serverWrite && ![400, 422].includes(error.status);
      emit({ saving: false, ready: needsReload ? false : state.ready,
        error: serverWrite ? serverErrorMessage(error, "save") : `저장하지 못했습니다. ${error.message}` });
      return false;
    }
  }

  return {
    snapshot: () => state,
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    reload, change,
    start() {
      reload();
      const sync = (event) => {
        if (event.key === null || event.key === viewerPreferencesKey(projectId)) emit({ data: { ...state.data, preferences: preferencesOrEmpty() } });
        if (mode === "LOCAL" && (event.key === null || event.key === operationsKey(projectId))) reload();
      };
      events?.addEventListener("storage", sync);
      return () => { controller?.abort(); state = { ...state, loading: false, saving: false }; events?.removeEventListener("storage", sync); };
    },
    ingest(incoming) {
      if (mode === "LOCAL" && state.ready && incoming.length && ingestNotifications(state.data, incoming) !== state.data) change((data) => ingestNotifications(data, incoming));
    },
  };
}
