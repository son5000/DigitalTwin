export function pendingAlarms(alarms) {
  const levels = new Map();
  let severity;
  for (const alarm of alarms) {
    if (alarm.acknowledgedAt || !["WARNING", "DANGER"].includes(alarm.severity)) continue;
    levels.set(alarm.id, alarm.severity);
    if (severity !== "DANGER") severity = alarm.severity;
  }
  return { levels, severity };
}

export function hasNewAlarm(previous, current) {
  for (const [id, severity] of current) {
    if (!previous.has(id) || (previous.get(id) === "WARNING" && severity === "DANGER")) return true;
  }
  return false;
}
