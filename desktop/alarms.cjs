// Only the main process polls. Chromium throttles timers in minimized windows.
const POLL_MS = 5000;
const CATALOG_MS = 60000;
const list = (value) => Array.isArray(value) ? value : [];
const label = (value) => typeof value === "string" ? value.trim() : "";
const part = (id) => {
  if (!id || id === "." || id === "..") throw new Error("Invalid identifier");
  return encodeURIComponent(id);
};

function alarmTargets(project, layout) {
  const config = layout.observationConfig ?? {};
  const equipment = new Map();
  const add = (id, name) => {
    if (label(id)) equipment.set(id, label(name) || equipment.get(id) || "");
  };
  const collect = (items) => list(items).forEach((item) => add(item?.id, item?.name));
  Object.values(layout.equipmentByFloorId ?? {}).forEach(collect);
  Object.values(layout.roomScenes ?? {}).forEach((room) => collect(room?.equipment));
  collect(layout.equipment);
  collect(list(layout.hierarchy?.nodes).filter((node) => node?.type === "EQUIPMENT"));
  for (const binding of [...list(layout.sensorBindings ?? config.sensorBindings), ...list(layout.serverBindings ?? config.serverBindings)]) {
    add(binding?.equipmentId);
    list(binding?.equipmentIds).forEach((id) => add(id));
  }
  const names = new Map();
  for (const roi of [...list(layout.importedRois), ...list(layout.observationPoints ?? config.observationPoints)]) {
    if (!roi?.equipmentId) continue;
    add(roi.equipmentId);
    if (roi.id && roi.name) names.set(JSON.stringify([roi.equipmentId, roi.id]), label(roi.name));
  }
  for (const site of list(layout.siteObjects)) {
    if (site && (equipment.has(site.id) || ["OUTDOOR_EQUIPMENT", "CUSTOM_EQUIPMENT", "INDUSTRIAL",
      "ELECTRICAL", "LOGISTICS", "PIPE_TANK"].includes(site.assetKind))) add(site.id, site.name);
  }
  return [...equipment].map(([equipmentId, equipmentName]) => ({
    projectId: project.id, apiId: project.externalProjectId || project.id, projectName: project.name,
    equipmentId, equipmentName, names,
  }));
}

function openAlarm(target, row) {
  const { projectId, apiId, projectName, equipmentId, equipmentName, names } = target;
  const id = row?.alarmId ?? row?.alarm_id ?? row?.id;
  const severity = row?.severity;
  if (id == null || !String(id) || !["WARNING", "DANGER", "MAJOR", "CRITICAL"].includes(severity)
      || (row.equipmentId ?? row.equipment_id ?? equipmentId) !== equipmentId
      || ![apiId, projectId].includes(row.projectId ?? row.project_id ?? apiId)
      || row.acknowledgedAt || row.acked_at || row.acknowledged_at || row.clearedAt || row.cleared_at
      || row.acknowledged || row.cleared || !["OPEN", "ACTIVE"].includes(row.state ?? row.status ?? "OPEN")) return null;
  const roiId = row.feRoiId ?? row.fe_roi_id ?? row.roiId;
  return {
    key: JSON.stringify([projectId, equipmentId, String(id)]), projectId, equipmentId, projectName, equipmentName,
    danger: severity !== "WARNING", name: names.get(JSON.stringify([equipmentId, roiId])) || label(row.roiName) || label(row.name),
    message: label(row.message) || label(row.description) || label(row.title),
    time: row.occurredAt ?? row.occurred_at ?? row.first_raised_at ?? row.raised_at,
  };
}

async function parallel(items, work, signal) {
  const queue = items.values();
  await Promise.all(Array.from({ length: Math.min(items.length, 4) }, async () => {
    for (const item of queue) {
      if (signal.aborted) return;
      try { await work(item); } catch { /* Keep other projects live during partial outages. */ }
    }
  }));
}

function createAlarmMonitor(config, fetch, publish) {
  const controller = new AbortController();
  const { signal } = controller;
  const projects = new Map();
  const active = new Map();
  const dismissed = new Set();
  let pollTimer, catalogTimer, polling = false;

  async function get(url) {
    const response = await fetch(url, { cache: "no-store", redirect: "error",
      signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]) });
    if (!response.ok) throw new Error(String(response.status));
    const body = await response.json();
    return body.data ?? body;
  }

  function update(remove, next) {
    if (signal.aborted) return;
    let changed = false, notify = false;
    for (const [key, alarm] of active) {
      if (remove(alarm) && !next.has(key)) {
        active.delete(key);
        dismissed.delete(key);
        changed = true;
      }
    }
    for (const [key, alarm] of next) {
      const old = active.get(key);
      if (!old || (!old.danger && alarm.danger)) {
        dismissed.delete(key);
        notify = true;
      }
      if (!old || old.danger !== alarm.danger || old.message !== alarm.message || old.name !== alarm.name
          || old.projectName !== alarm.projectName || old.equipmentName !== alarm.equipmentName) changed = true;
      active.set(key, alarm);
    }
    if (changed) publish(pending(), notify);
  }
  function pending() {
    return [...active.values()].filter((alarm) => !dismissed.has(alarm.key))
      .sort((a, b) => Number(b.danger) - Number(a.danger) || (Date.parse(b.time) || 0) - (Date.parse(a.time) || 0));
  }

  async function poll() {
    if (polling || signal.aborted) return;
    clearTimeout(pollTimer);
    polling = true;
    const targets = [...projects.values()].flatMap((project) => project.targets);
    await parallel(targets, async (target) => {
      const { apiId, projectId, equipmentId } = target;
      const data = await get(config.VITE_MONITORING_API_BASE + "/projects/" + part(apiId)
        + "/equipment/" + part(equipmentId) + "/alarms");
      if (!projects.get(projectId)?.targets.includes(target) || !Array.isArray(data.alarms)
          || (data.equipmentId && data.equipmentId !== equipmentId)) return;
      const next = new Map();
      for (const row of data.alarms) {
        const alarm = openAlarm(target, row);
        if (alarm) next.set(alarm.key, alarm);
      }
      update((alarm) => alarm.projectId === projectId && alarm.equipmentId === equipmentId, next);
    }, signal);
    polling = false;
    if (!signal.aborted && projects.size) pollTimer = setTimeout(poll, POLL_MS);
  }

  // Read only configuration JSON when a saved revision changes. Never load the project's 3D assets.
  async function refresh() {
    const base = config.VITE_PROJECT_API_BASE + "/projects";
    const ids = new Set(), cursors = new Set();
    let cursor;
    do {
      const query = new URLSearchParams({ limit: "100" });
      if (cursor) query.set("cursor", cursor);
      const page = await get(base + "?" + query);
      if (!Array.isArray(page.items) || signal.aborted) return;
      const changed = [];
      for (const item of page.items) {
        if (!item?.id || !item.revision || ids.has(item.id)) continue;
        ids.add(item.id);
        const old = projects.get(item.id);
        if (old?.revision !== item.revision || old.name !== item.name || old.externalProjectId !== item.externalProjectId) changed.push(item);
      }
      await parallel(changed, async (item) => {
        const { project } = await get(base + "/" + part(item.id) + "?mode=editor");
        if (signal.aborted || project?.id !== item.id || !project.layout) return;
        const targets = alarmTargets({ ...item, externalProjectId: project.externalProjectId ?? item.externalProjectId }, project.layout);
        projects.set(item.id, { revision: project.revision, name: item.name, externalProjectId: item.externalProjectId, targets });
      }, signal);
      cursor = page.nextCursor;
      if (cursor && cursors.has(cursor)) return;
      cursors.add(cursor);
    } while (cursor && !signal.aborted);
    for (const id of projects.keys()) if (!ids.has(id)) projects.delete(id);
    update((alarm) => !projects.get(alarm.projectId)?.targets.some((t) => t.equipmentId === alarm.equipmentId), new Map());
    await poll();
  }

  async function start() {
    let delay = CATALOG_MS;
    try { await refresh(); }
    catch { delay = POLL_MS; }
    if (!signal.aborted) catalogTimer = setTimeout(start, delay);
  }
  return {
    start, pending,
    dismiss(key) {
      if (!active.has(key)) return;
      dismissed.add(key);
      publish(pending(), false);
    },
    stop() {
      controller.abort();
      clearTimeout(pollTimer);
      clearTimeout(catalogTimer);
    },
  };
}

module.exports = { createAlarmMonitor };
