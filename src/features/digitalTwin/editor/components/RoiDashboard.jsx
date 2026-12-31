import { ULTRASOUND, ultrasoundUnit } from "../model/ultrasonicLevels.js";
import { getRoiReading, isObservationRoi, roiToObservationPoint, ROI_METRICS, ROI_STATUSES } from "../model/roiMonitoring.js";
import { observationReadings, observationStatus } from "../model/observationReadings.js";
import { LED_COLORS, gaugeAngleForValue, ledDetectionMode, stateLabel, statePair } from "../model/observationProfiles.js";
import GeneralObservationDashboard from "./GeneralObservationDashboard.jsx";
import EnclosureSpaceInfo from "./EnclosureSpaceInfo.jsx";
import styles from "./MonitoringRoiWorkspace.module.css";

const CONNECTION_LABELS = {
  CONNECTED: "데이터 연결됨", CONNECTING: "데이터 연결 중", RECONNECTING: "데이터 재연결 중",
  DISCONNECTED: "데이터 연결 대기", ERROR: "데이터 연결 오류", DEMO: "예시 데이터 · 실측 아님",
};

function formatValue(row) {
  if (row.displayValue) return row.displayValue;
  if (row.value === null) return "수신 대기";
  return `${Number(row.value.toFixed(2))}${row.unit ? ` ${row.unit}` : ""}`;
}

function formatLastValid(row) {
  const record = row.lastValid;
  if (record == null) return null;
  const rawValue = record && typeof record === "object"
    ? record.stateCode ?? record.state_code ?? record.state?.code ?? record.displayValue ?? record.value
    : record;
  const code = String(rawValue ?? "").toUpperCase();
  const value = code === "POWER_ON" || rawValue === 1 || rawValue === true ? "켜짐"
    : code === "POWER_OFF" || rawValue === 0 || rawValue === false ? "꺼짐"
    : typeof rawValue === "number" && row.unit ? `${rawValue}${row.unit}` : String(rawValue ?? "");
  const measuredAt = row.lastValidMeasuredAt ?? (record && typeof record === "object" ? record.measuredAt ?? record.measured_at : null);
  return `${value || "값 없음"}${measuredAt && Number.isFinite(Date.parse(measuredAt)) ? ` · ${new Date(measuredAt).toLocaleString("ko-KR")}` : ""}`;
}

function SettingsDisclosure({ compact, label, children }) {
  return compact ? <details className={styles.cameraSettings}><summary>{label}</summary>{children}</details> : children;
}

export default function RoiDashboard({ roi, sensors = [], readings, now, connection, demo, geometryChanged, onEdit, equipment, projectId, model, compact = false }) {
  const point = isObservationRoi(roi) ? roiToObservationPoint(roi) : null;
  const validReadings = geometryChanged ? [] : readings;
  const legacy = point ? null : getRoiReading(roi, validReadings.find((item) => item.roiId === roi.id), now, sensors);
  const allRows = point ? observationReadings(point, sensors, validReadings, now) : [];
  const state = point ? observationStatus(allRows) : { level: legacy.status, label: ROI_STATUSES[legacy.status].label };
  const rows = point ? allRows.filter((row) => row.visible !== false) : ROI_METRICS.filter((metric) => roi.displayMetrics.includes(metric.id)).map((metric) => ({
    id: metric.id, metric: metric.id, name: metric.label, unit: metric.id === ULTRASOUND ? legacy.ultrasoundUnit ?? ultrasoundUnit(roi) : metric.unit, value: legacy.values[metric.id], state,
  }));
  const receivedCount = rows.filter((row) => row.value !== null).length;
  const measurement = point?.measurements?.[0], profile = measurement?.analysisConfig ?? {};
  const pair = ["vision.switchState", "vision.valveState"].includes(measurement?.metric)
    ? statePair(profile.pairId ?? (measurement.metric === "vision.valveState" ? "OPEN_CLOSED" : "POWER")) : null;
  return <section className={styles.dashboard} data-compact={compact} aria-label={`${roi.name} 대시보드`}>
    {!compact && <div className={styles.dashboardHeading}>
      <div><h2>{roi.name}</h2><span data-status={state.level}>{state.label}</span></div>
      <button type="button" onClick={onEdit} aria-label={`${roi.name} 설정`}>설정</button>
    </div>}
    {!compact && <div className={styles.dashboardSummary}>
      <span>{receivedCount && connection === "DISCONNECTED" ? "관측 데이터 표시 중" : demo ? CONNECTION_LABELS.DEMO : CONNECTION_LABELS[connection] ?? "데이터 연결 대기"}</span>
      <strong>수신 {receivedCount} / {rows.length}</strong>
    </div>}
    {!geometryChanged && <EnclosureSpaceInfo equipment={equipment} target={roi} sensors={sensors} />}
    {geometryChanged && <p className={styles.error} role="alert">모델이 변경되어 측정값을 표시할 수 없습니다. 설정에서 관심 영역을 확인하세요.</p>}
    {measurement?.metric !== "GENERAL" && <dl className={styles.metricCards}>
      {rows.map((row) => <div key={row.id} data-status={row.state.level}>
        <dt>{row.name}</dt>
        <dd data-empty={row.value === null}>{formatValue(row)}</dd>
        <dd className={styles.metricMeta}>
          <span>{point ? (row.sourceNames?.length ? row.sourceNames.join(", ") : row.sourceMode === "EQUIPMENT_REGION" ? "이 영역에서 감지" : sensors.find((sensor) => sensor.id === row.sensorId)?.name ?? "연결된 카메라 없음") : "영역 측정값"}</span>
          <span>{row.metric === "vision.gaugeValue" && Number.isFinite(row.needleAngleDeg) ? `바늘 ${row.needleAngleDeg.toFixed(1)}° · ` : ""}{row.resultStatus ? row.state.label : row.value === null ? "데이터 없음" : row.state.label}</span>
          {row.reason && <span>{row.reason}</span>}
          {formatLastValid(row) && <span>마지막 유효값: {formatLastValid(row)}</span>}
          {row.metric === "vision.gaugeValue" && row.measuredAt && <span>촬영 {new Date(row.measuredAt).toLocaleString("ko-KR")}{row.method ? ` · ${row.method}` : ""}{row.configVersion != null ? ` · 설정 v${row.configVersion}` : ""}</span>}
        </dd>
      </div>)}
    </dl>}
    {measurement?.metric === "GENERAL" && equipment && <GeneralObservationDashboard key={roi.id} roi={roi} point={point} rows={rows} sensors={sensors} equipment={equipment} projectId={projectId} model={model} demo={demo} compact={compact} />}
    {measurement?.metric === "vision.gaugeValue" && <SettingsDisclosure compact={compact} label="게이지 판독 기준"><dl className={styles.geometrySummary}>
      <div><dt>바늘 시작</dt><dd>{Number.isFinite(profile.scale?.startAngleDeg) ? `${profile.scale.startAngleDeg}° · ${profile.scale.startValue}${measurement.unit ? ` ${measurement.unit}` : ""}` : "미설정"}</dd></div>
      <div><dt>바늘 끝</dt><dd>{Number.isFinite(profile.scale?.endAngleDeg) ? `${profile.scale.endAngleDeg}° · ${profile.scale.endValue}${measurement.unit ? ` ${measurement.unit}` : ""}` : "미설정"}</dd></div>
      {(measurement.rules ?? []).map((rule, index) => <div key={index}><dt>{rule.severity === "DANGER" ? "이상" : "주의"} 기준</dt><dd>{rule.threshold} {measurement.unit} · {gaugeAngleForValue(profile.scale, rule.threshold)?.toFixed(1) ?? "—"}°</dd></div>)}
    </dl></SettingsDisclosure>}
    {pair && <SettingsDisclosure compact={compact} label="상태 판정 기준"><dl className={styles.geometrySummary}>
      <div><dt>기준 사진의 상태</dt><dd>{profile.referenceState ? stateLabel(profile.referenceState) : "미설정"}</dd></div>
      <div><dt>비교할 상태</dt><dd>{stateLabel(pair.slice(1).find((code) => code !== profile.referenceState))}</dd></div>
      <div><dt>기준 사진</dt><dd>{profile.referenceFrame?.name ?? "미설정"}</dd></div>
    </dl></SettingsDisclosure>}
    {measurement?.metric === "vision.ledState" && <SettingsDisclosure compact={compact}
      label={ledDetectionMode(profile) === "ON_OFF" ? "LED 켜짐·꺼짐 상태" : "LED 색상별 상태"}><dl className={styles.geometrySummary}>
      {ledDetectionMode(profile) === "ON_OFF" ? ["POWER_ON", "POWER_OFF"].map((code) => <div key={code}>
        <dt>{code === "POWER_ON" ? "켜짐" : "꺼짐"}</dt>
        <dd>{{ NORMAL: "정상", WARNING: "주의", DANGER: "이상" }[profile.states?.[code]?.level] ?? "판정 미설정"}
          {profile.states?.[code]?.referenceFrame ? " · 기준 사진 등록" : " · 기준 사진 없음"}</dd>
      </div>) : (profile.colors ?? []).map((entry) => <div key={entry.colorKey}>
        <dt>{LED_COLORS.find((color) => color.id === entry.colorKey)?.label ?? entry.colorKey}</dt>
        <dd>{stateLabel(entry.stateCode)} · {{ NORMAL: "정상", WARNING: "주의", DANGER: "이상" }[entry.level] ?? "정상"}</dd>
      </div>)}
      {ledDetectionMode(profile) === "COLOR" && !profile.colors?.length && <div><dt>색상별 상태</dt><dd>미설정</dd></div>}
    </dl></SettingsDisclosure>}
    {!rows.length && <p className={styles.hint}>표시할 측정 항목이 없습니다. 설정에서 항목을 지정하세요.</p>}
    {measurement?.metric !== "GENERAL" && rows.length > 0 && receivedCount < rows.length && <p className={styles.hint}>수신 대기 항목은 유효한 최신 측정값이 없습니다.</p>}
    {legacy?.measuredAt && <small className={styles.hint}>최근 측정 {new Date(legacy.measuredAt).toLocaleString("ko-KR")}</small>}
    {point && !compact && <dl className={styles.geometrySummary}>
      <div><dt>관측 범위</dt><dd>{point.geometryType === "PLANE" ? "평면" : "입체"}</dd></div>
      <div><dt>{point.geometryType === "PLANE" ? "가로 × 세로" : "반경"}</dt><dd>{point.geometryType === "PLANE" ? `${point.planeWidth.toFixed(2)} × ${point.planeHeight.toFixed(2)} m` : `${point.radius.toFixed(2)} m`}</dd></div>
    </dl>}
  </section>;
}
