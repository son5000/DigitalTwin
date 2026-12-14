export const ASSET_TABS = { overview: "현황", notifications: "알림", info: "자산 정보", people: "담당자·AS센터", tickets: "고장·정비 접수", reports: "운영 보고서" };
export const ASSET_SERVICES = ["assets", "people", "tickets", "reports"];
export const PRIMARY_SERVICES = ["assets", "notifications", "settings", "profile"];

export function getAssetContext(search = "", section = "assets") {
  const params = new URLSearchParams(search);
  const requested = params.get("tab") || (ASSET_SERVICES.includes(section) && section !== "assets" ? section : "overview");
  return { assetId: params.get("asset") || "", tab: Object.hasOwn(ASSET_TABS, requested) ? requested : "overview" };
}

export function belongsToAsset(record, asset) {
  const ids = new Set([asset.id, asset.worldKey, asset.sourceId].filter(Boolean));
  // A location shared by multiple assets is not evidence of an asset assignment.
  return Boolean(record.assetId ? ids.has(record.assetId) : record.equipmentId && ids.has(record.equipmentId));
}

export function scopeReportToAsset(report, asset) {
  return { ...report, assets: report.assets.filter((item) => item.id === asset.id),
    tickets: report.tickets.filter((item) => belongsToAsset(item, asset)),
    notifications: report.notifications.filter((item) => belongsToAsset(item, asset)) };
}

export function operationsForAsset(data, asset) {
  if (!asset) return data;
  const targets = new Set([asset.id, asset.worldKey, asset.locationId, ...(asset.locationIds || [])].filter(Boolean));
  return { ...data,
    people: data.people.filter((person) => [asset.managerId, asset.centerId].includes(person.id) || person.targets?.some((id) => targets.has(id))),
    tickets: data.tickets.filter((item) => belongsToAsset(item, asset)),
    notifications: data.notifications.filter((item) => belongsToAsset(item, asset)),
    reports: data.reports.filter((report) => report.assets.some((item) => item.id === asset.id)).map((report) => scopeReportToAsset(report, asset)),
  };
}
