import styles from "./MonitoringRoiWorkspace.module.css";

const confidence = { HIGH: "높음", MEDIUM: "보통", LOW: "낮음", PROVISIONAL: "잠정" };
const time = (value) => new Date(value).toLocaleTimeString("ko-KR", { hour12: false });
const format = (value) => Number(value.toFixed(3));

function reasonLabel(code) {
  if (/DOOR.*OPEN/.test(code)) return "문 열림 · 내부 위치 판정 보류";
  if (/DOOR/.test(code)) return "실제 문 상태 확인 필요";
  if (/SHARED|COMPETING|AMBIGUOUS|MULTIPLE_LOCATIONS/.test(code)) return "같은 방향에 여러 위치 가능";
  if (/PLANE/.test(code)) return "기준 평면 미확인";
  if (/REFLECT/.test(code)) return "반사 가능";
  if (/NO_OBSTACLE_DATA|OBSTACLE.*(UNKNOWN|MISSING|UNAVAILABLE)|NO_ACOUSTIC_MODEL/.test(code)) return "차폐 정보 없음";
  if (/DIRECT_PATH_CLEAR|NO_OBSTRUCTION_CONFIRMED/.test(code)) return "차폐 없음 확인";
  if (/BLOCK|OCCLUD|OBSTRUCT/.test(code)) return "직접 경로 차단";
  if (/SYNC|TIME_SKEW/.test(code)) return "관측 시각 불일치";
  if (/BASELINE/.test(code)) return "정상 기준 확인 필요";
  if (/INSUFFICIENT|SINGLE_ARRAY/.test(code)) return "독립 관측 부족";
  if (/NO_DIRECTION|NO_AZIMUTH/.test(code)) return "측정 방향 없음";
  return code;
}

function LocalAngle({ bearing }) {
  return <div className={styles.localAngle}>
    {bearing.angle != null && <svg viewBox="-18 -18 36 36" width="36" height="36" aria-hidden="true">
      <circle r="15" fill="none" stroke="currentColor" opacity=".35" />
      {Array.from({ length: 12 }, (_, i) => <path key={i} d="M0 -15V-12" transform={`rotate(${i * 30})`} stroke="currentColor" />)}
      <path d="M0 -6V-16" transform={`rotate(${bearing.angle})`} stroke="var(--viewer-accent, #76c6ff)" strokeWidth="3" />
    </svg>}
    <div>{bearing.name}<br /><small>{bearing.angle == null ? "3D 방향 확인" : `센서 기준 ${bearing.angle}°`} · 거리 미상</small></div>
  </div>;
}

export default function UltrasonicLocation({ localization, representation }) {
  return <section className={styles.location} aria-label="음원 위치">
    <strong>음원 위치</strong>
    {localization.message && <span>{localization.message}</span>}
    {localization.groups.map((group) => {
      const points = group.candidates.filter((item) => item.representation === representation);
      const reasons = [...new Set(group.reasons.map(reasonLabel))];
      const status = group.mode === "WITHHELD" ? "위치 판정 보류" : points.length ? `위치 후보 ${points.length}개`
        : group.bearings.length ? "방향만 확인" : group.candidates.length ? "현재 모델 표현과 불일치" : "측정 방향 없음";
      return <div key={group.spaceId}>
        <strong>{group.label} · {status}</strong>
        <small>{group.source === "SYNTHETIC" ? "합성 데이터" : "실물 관측"} · {time(group.measuredAt)}</small>
        {reasons.map((label) => <span key={label}>{label}</span>)}
        {group.obstacleIds.length > 0 && <small>차단 장애물 · {group.obstacleIds.join(", ")}</small>}
        {group.bearings.map((item, index) => <LocalAngle key={index} bearing={item} />)}
        {points.map((item, index) => <div className={styles.locationPoint} key={index}>
          <strong>후보 {index + 1} · 신뢰도 {Object.hasOwn(confidence, item.confidence) ? confidence[item.confidence] : "미제공"}</strong>
          <span>모델 좌표 · {item.modelPosition.map(format).join(", ")} m</span>
          <span>기하 오차 반경 {format(item.radius)} m</span>
          <small>지지 센서 · {item.supportNames.join(", ")} · {time(item.measuredAt)}</small>
        </div>)}
      </div>;
    })}
  </section>;
}
