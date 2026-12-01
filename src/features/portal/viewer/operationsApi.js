import { assertProjectId, isRecord, projectRequest } from "../projects/projectConfigurationApi.js";

export const OPERATION_COLLECTIONS = ["assets", "people", "tickets", "reports", "notifications"];
const fields = {
  assets: ["name", "location", "locationId", "worldKey", "code", "model", "status", "managerId", "centerId", "inspectionDate", "warrantyDate", "note"],
  people: ["kind", "name", "company", "role", "phone", "email", "hours", "targets", "note", "archived"],
  tickets: ["title", "assetId", "locationId", "priority", "status", "managerId", "centerId", "dueDate", "description", "resolution", "notificationId"],
  profile: ["name", "department", "role", "phone", "email"],
};
const pick = (record, keys) => Object.fromEntries(keys.filter((key) => record[key] !== undefined).map((key) => [key, record[key]]));
const records = (items, collection) => Array.isArray(items) && items.every((item) => isRecord(item) && typeof item.id === "string" && item.id
  && typeof item[["assets", "people"].includes(collection) ? "name" : "title"] === "string"
  && (item.history === undefined || Array.isArray(item.history) && item.history.every((entry) => isRecord(entry)
    && ["at", "actor", "action", "note"].every((key) => entry[key] === undefined || typeof entry[key] === "string"))))
  && new Set(items.map((item) => item.id)).size === items.length;

export function validateOperationsSnapshot(result, projectId, baseRevision = -1) {
  if (!isRecord(result) || result.projectId !== projectId || !Number.isSafeInteger(result.revision) || result.revision < 0
    || result.revision <= baseRevision || !isRecord(result.operations) || result.operations.version !== 1
    || OPERATION_COLLECTIONS.some((key) => !records(result.operations[key], key)) || !isRecord(result.operations.profile)
    || result.operations.reports.some((report) => ["assets", "tickets", "notifications"].some((key) => !records(report[key], key)))
    || result.operations.people.some((person) => person.targets !== undefined && (!Array.isArray(person.targets) || person.targets.some((id) => typeof id !== "string")))) {
    throw new Error("운영 데이터 응답 형식 또는 버전을 확인해 주세요.");
  }
  return { revision: result.revision, data: { version: 1, ...Object.fromEntries(OPERATION_COLLECTIONS.map((key) => [key, result.operations[key]])), profile: result.operations.profile } };
}

export function operationsPath(projectId) {
  assertProjectId(projectId);
  return `/projects/${encodeURIComponent(projectId)}/operations`;
}

export async function loadOperations(projectId, signal, request = projectRequest) {
  return validateOperationsSnapshot(await request(operationsPath(projectId), { signal }), projectId);
}

// A UI edit produces one domain command, never a replacement of the ledger.
export function createOperationsCommand(previous, next) {
  const changes = [];
  for (const collection of OPERATION_COLLECTIONS) {
    if (previous[collection].some((record) => !next[collection].some((item) => item.id === record.id))) throw new Error("운영 이력은 삭제할 수 없습니다.");
    for (const record of next[collection]) {
      const old = previous[collection].find((item) => item.id === record.id);
      if (JSON.stringify(old) === JSON.stringify(record)) continue;
      if (typeof record.id !== "string" || !record.id) throw new Error("운영 항목 ID를 확인하세요.");
      if (collection === "reports") {
        if (old) throw new Error("생성된 보고서는 수정할 수 없습니다.");
        changes.push({ method: "POST", path: "/reports", record: { id: record.id, ...pick(record, ["title", "from", "to", "assetId"]), timeZone: "Asia/Seoul" } });
      } else if (collection === "notifications") {
        if (!old) throw new Error("서버 알림은 서버에서만 생성합니다.");
        changes.push({ method: "PATCH", path: `/notifications/${encodeURIComponent(record.id)}`, record: { status: record.status, note: record.history?.at(-1)?.note || "" } });
      } else changes.push({ method: "PUT", path: `/${collection}/${encodeURIComponent(record.id)}`, record: pick(record, fields[collection]) });
    }
  }
  if (JSON.stringify(previous.profile) !== JSON.stringify(next.profile)) changes.push({ method: "PUT", path: "/me", record: pick(next.profile, fields.profile) });
  if (changes.length !== 1) throw new Error("한 번에 하나의 운영 항목만 저장하세요.");
  return changes[0];
}

export async function saveOperationsCommand(projectId, revision, command, signal, request = projectRequest) {
  if (!Number.isSafeInteger(revision) || revision < 0) throw new Error("운영 데이터 버전을 확인하세요.");
  const result = await request(`${operationsPath(projectId)}${command.path}`, {
    method: command.method, signal,
    body: JSON.stringify({ baseRevision: revision, clientRequestId: crypto.randomUUID(), ...command.record }),
  });
  return validateOperationsSnapshot(result, projectId, revision);
}
