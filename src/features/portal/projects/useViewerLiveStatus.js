import { useEffect, useMemo, useRef, useState } from "react";
import { backendFeMode, equipmentPath, monitoringRequest } from "../../digitalTwin/editor/api/monitoringClient.js";
import { serverAlarmId } from "../../digitalTwin/editor/model/monitoringContract.js";
import { deviceCapabilities } from "../../digitalTwin/editor/model/sensorConnections.js";
import { projectApiBase } from "./projectConfigurationApi.js";
import { ultrasonicHotspots, ultrasonicSources } from "./ultrasonicSources.js";
import { reportCommunicationError } from "../viewer/viewerCommunication.js";
import { getViewerEquipmentContext } from "../viewer/worldTreeModel.js";
import { loadEnclosureSnapshot, loadEquipmentAlarms, loadEquipmentMapping, normalizeEnclosureRoiMeasurements, openViewerEvents, summarizeEnclosure } from "./projectViewerLiveApi.js";

const DISCONNECTED = { snapshot: null, status: "DISCONNECTED", error: "", now: 0 };

export default function useViewerLiveStatus(projectId, revision, enabled, tree, layout, observationPoints) {
  const key = `${projectId}:${revision}`;
  const [state, setState] = useState({ ...DISCONNECTED, key });
  const refreshRef = useRef(null);
  const equipmentNames = useMemo(() => new Map([...tree.nodes.values()]
    .filter((node) => ["EQUIPMENT", "SITE_OBJECT"].includes(node.type) && getViewerEquipmentContext(tree, node))
    .map((node) => [node.id, node.label])), [tree]);
  const sensorBindings = useMemo(() => layout.sensorBindings ?? layout.observationConfig?.sensorBindings ?? [], [layout]);

  useEffect(() => {
    if (!enabled || !projectId || !projectApiBase || !Number.isInteger(revision) || revision < 1) return;
    let active = true, stream, reconnectTimer, pollTimer, requestVersion = 0, lastSnapshotAt = 0;
    const controller = new AbortController();
    const mappings = new Map(), snapshots = new Map(), eventSequences = new Map();
    const alarmLists = new Map();
    let alarmVersion = 0, lastAlarmRequest = 0;
    const equipmentIds = [...equipmentNames.keys()];
    const viewTypes = (equipmentId) => {
      const types = new Set(sensorBindings.filter((item) => item.equipmentIds?.includes(equipmentId))
        .flatMap(deviceCapabilities).filter((value) => ["VISION", "THERMAL", "ULTRASONIC"].includes(value)));
      return types.size ? [...types] : ["VISION"];
    };
    const reportError = (error) => {
      if (active && error.name !== "AbortError") setState((current) => ({ ...current, key, status: "ERROR", error: error.message, now: Date.now() }));
    };
    function report(alarmsOnly = false) {
      if (!active) return;
      const equipment = [], sensors = [], alarms = [], audioSources = [], hotspots = [];
      for (const equipmentId of equipmentIds) {
        const uid = mappings.get(equipmentId);
        const equipmentSnapshots = uid ? snapshots.get(equipmentId) ?? [] : [];
        const summary = summarizeEnclosure(equipmentId, equipmentSnapshots, sensorBindings, alarmLists.get(equipmentId), observationPoints);
        audioSources.push(...ultrasonicSources(equipmentId, uid, equipmentSnapshots, sensorBindings));
        const ultrasound = equipmentSnapshots.find((snapshot) => snapshot.view?.view_type === "ULTRASONIC");
        if (ultrasound) hotspots.push(...ultrasonicHotspots(equipmentId, ultrasound));
        equipment.push({ ...summary.equipment, ultrasonicLocalization: ultrasound?.ultrasonicLocalization,
          ultrasonicRevision: ultrasound?.projectRevision, ultrasonicClockOffset: ultrasound?.clockOffset });
        sensors.push(...summary.sensors);
        for (const alarm of summary.alarms) {
          const name = [equipmentNames.get(equipmentId), alarm.name].filter(Boolean).join(" · ");
          alarms.push({ ...alarm, name: name || equipmentId });
        }
      }
      const measurements = equipmentIds.flatMap((equipmentId) => {
        const uid = mappings.get(equipmentId);
        return uid ? normalizeEnclosureRoiMeasurements(equipmentId, snapshots.get(equipmentId) ?? [], observationPoints) : [];
      });
      measurements.push(...audioSources.flatMap((source) => source.readings)
        .filter((reading) => reading.pointId && reading.measurementId && Number.isInteger(reading.revision)));
      const snapshot = { projectId, revision, generatedAt: new Date().toISOString(), equipment, sensors, alarms, audioSources, measurements, hotspots };
      setState((previous) => alarmsOnly ? { ...previous, snapshot, now: Date.now() } : { key, snapshot,
        status: [...mappings.values()].some(Boolean) ? "CONNECTED" : "UNMAPPED", error: "", now: Date.now() });
    }
    // Alarm delivery must not wait for a camera snapshot or a new texture.
    async function refreshAlarms() {
      if (!backendFeMode) return;
      const version = ++alarmVersion;
      lastAlarmRequest = Date.now();
      const ids = equipmentIds.filter((id) => mappings.get(id));
      const results = await Promise.allSettled(ids.map((id) => loadEquipmentAlarms(projectId, id, controller.signal)));
      if (!active || version !== alarmVersion) return;
      results.forEach((result, index) => {
        if (result.status === "fulfilled") alarmLists.set(ids[index], result.value);
      });
      if (results.some((result) => result.status === "fulfilled")) report(true);
    }
    async function refresh() {
      const version = ++requestVersion;
      try {
        const requests = equipmentIds.flatMap((equipmentId) => {
          const uid = mappings.get(equipmentId);
          if (!uid) return [];
          return [...new Set(viewTypes(equipmentId))].map(async (type) => {
            const snapshot = await loadEnclosureSnapshot(uid, type, projectId, equipmentId, controller.signal);
            return [equipmentId, { ...snapshot, clockOffset: Date.parse(snapshot.server_time) - Date.now(),
              view: { view_type: type, ...snapshot.view } }];
          });
        });
        const entries = await Promise.all(requests);
        if (!active || version !== requestVersion) return;
        lastSnapshotAt = Date.now();
        snapshots.clear();
        for (const [equipmentId, snapshot] of entries) snapshots.set(equipmentId, [...(snapshots.get(equipmentId) ?? []), snapshot]);
        report();
      } catch (error) { reportError(error); }
    }
    const refreshAll = () => Promise.all([refresh(), refreshAlarms()]);
    refreshRef.current = refreshAll;
    function connect() {
      if (!active || ![...mappings.values()].some(Boolean)) return;
      try {
        stream = openViewerEvents();
        stream.onopen = () => {
          eventSequences.clear();
          for (const uid of new Set([...mappings.values()].filter(Boolean))) {
            stream.send(JSON.stringify({ op: "SUBSCRIBE", enclosure_uid: uid }));
          }
          void refresh();
        };
        stream.onmessage = (event) => {
          try {
            const notice = JSON.parse(event.data);
            if (!notice || !["texture.changed", "observation.changed", "alarm.changed", "command.changed"].includes(notice.type)
              || ![...mappings.values()].includes(notice.enclosure_uid)) return;
            if (typeof notice.stream_epoch !== "string" || !/^\d+$/.test(notice.seq)) return;
            const last = eventSequences.get(notice.enclosure_uid);
            const sequence = BigInt(notice.seq);
            if (last?.epoch === notice.stream_epoch && sequence <= last.sequence) return;
            eventSequences.set(notice.enclosure_uid, { epoch: notice.stream_epoch, sequence });
            if (notice.type === "alarm.changed") void refreshAlarms();
            void refresh();
          } catch { /* Invalid notifications do not replace the last valid REST snapshot. */ }
        };
        stream.onclose = () => {
          if (!active) return;
          requestVersion++;
          lastSnapshotAt = 0;
          // Do not let an alarm-only refresh republish positions from the previous connection.
          for (const list of snapshots.values()) {
            for (const item of list) if (item.view?.view_type === "ULTRASONIC") {
              item.hotspots = [];
              item.ultrasonicLocalization = null;
            }
          }
          reportCommunicationError();
          setState((current) => ({ ...current, key, status: "RECONNECTING", error: "실시간 통지를 다시 연결하는 중입니다.", now: Date.now() }));
          reconnectTimer = setTimeout(connect, 3000);
        };
        stream.onerror = () => { stream.close(); };
      } catch (error) { reportError(error); reconnectTimer = setTimeout(connect, 3000); }
    }
    async function start() {
      try {
        const entries = await Promise.all(equipmentIds.map(async (id) => [id, await loadEquipmentMapping(projectId, id, controller.signal)]));
        if (!active) return;
        for (const [id, uid] of entries) mappings.set(id, uid);
        await refreshAll();
        if (active) connect();
      } catch (error) { reportError(error); }
    }
    void Promise.resolve().then(() => {
      if (!active) return;
      setState({ ...DISCONNECTED, key, status: "CONNECTING", now: Date.now() });
      void start();
    });
    // The device expires after 10 s. Avoid polling on top of fresh event updates.
    const hasUltrasound = equipmentIds.some((id) => viewTypes(id).includes("ULTRASONIC"));
    pollTimer = setInterval(() => {
      if (Date.now() - lastAlarmRequest >= 14000 && [...mappings.values()].some(Boolean)) void refreshAlarms();
      if (hasUltrasound && Date.now() - lastSnapshotAt < 3000) return;
      if ([...mappings.values()].some(Boolean)) void refresh(); else void start();
    }, hasUltrasound ? 5000 : 15000);
    const clock = setInterval(() => { if (active) setState((current) => ({ ...current, now: Date.now() })); }, 3000);
    return () => { refreshRef.current = null; active = false; controller.abort(); stream?.close(); clearTimeout(reconnectTimer); clearInterval(pollTimer); clearInterval(clock); };
  }, [key, projectId, revision, enabled, equipmentNames, sensorBindings, observationPoints]);

  async function acknowledge(alarm) {
    const alarmId = serverAlarmId(alarm);
    if (alarmId == null || !equipmentNames.has(alarm.equipmentId)) throw new Error("경고 식별 정보를 확인할 수 없습니다.");
    const refresh = refreshRef.current;
    try {
      await monitoringRequest(`${equipmentPath(projectId, alarm.equipmentId)}/alarms/${encodeURIComponent(alarmId)}/acknowledge`, { method: "POST" });
    } catch (error) {
      if (error.status === 409) {
        if (refresh && refreshRef.current === refresh) await refresh();
        error.message = "이미 해제된 경고입니다. 최신 상태를 다시 확인해 주세요.";
      }
      throw error;
    }
    if (refresh && refreshRef.current === refresh) await refresh();
  }
  return enabled && projectApiBase && state.key === key ? { ...state, acknowledge } : { ...DISCONNECTED, key };
}
