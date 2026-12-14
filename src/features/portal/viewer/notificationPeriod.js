const DAY = 86_400_000;
const KST_OFFSET = 9 * 3_600_000;

export function notificationTime(item) {
  return item.occurredAt || item.time || item.createdAt;
}

export function notificationPeriod(period, from, to, now = Date.now()) {
  const end = now + 1;
  if (period === "all" || period === "open") return () => true;
  let start;
  if (period === "custom") {
    start = Date.parse(from + "T00:00:00+09:00");
    const until = Date.parse(to + "T00:00:00+09:00") + DAY;
    return (time) => time >= start && time < until;
  }
  if (period === "6months") {
    const date = new Date(now + KST_OFFSET);
    const day = date.getUTCDate();
    date.setUTCDate(1);
    date.setUTCMonth(date.getUTCMonth() - 5);
    date.setUTCDate(0);
    date.setUTCDate(Math.min(day, date.getUTCDate()));
    start = date.getTime() - KST_OFFSET;
  } else {
    start = now - Number(period) * DAY;
  }
  return (time) => time >= start && time < end;
}
