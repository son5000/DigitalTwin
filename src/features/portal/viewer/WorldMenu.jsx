import styles from "./WorldMenu.module.css";

function MenuItem({ label, shortLabel = label, count, active, onClick, title = label }) {
  const accessibleLabel = count > 0 ? `${label}, 미확인 ${count}건` : title;
  return <button type="button" className={styles.item} onClick={onClick} disabled={!onClick}
    aria-pressed={active} aria-label={accessibleLabel} title={accessibleLabel}>
    <span className={styles.label}>{label}</span>
    <span className={styles.shortLabel}>{shortLabel}</span>
    {count > 0 && <b className={styles.badge} aria-hidden="true">{count > 99 ? "99+" : count}</b>}
  </button>;
}

export default function WorldMenu({ sidebarOpen, onSidebarToggle, detailOpen, onDetailToggle, activeService, onServiceChange, onHome, notificationCount = 0 }) {
  const isDesktopApp = import.meta.env.MODE === "desktop";
  return <div className={styles.dock} data-camera-safe-ui="left">
    <nav className={styles.menu} aria-label="월드 도구">
      <div className={styles.group} role="group" aria-label="관측 화면">
        <MenuItem label="구조 탐색" shortLabel="탐색"
          title="구조 탐색 · 왼쪽 패널" active={sidebarOpen} onClick={onSidebarToggle} />
        <MenuItem label="상세 정보" shortLabel="상세"
          title="상세 정보 · 오른쪽 패널" active={detailOpen} onClick={onDetailToggle} />
      </div>
      {!isDesktopApp && <div className={styles.group}>
        <MenuItem label="운영 관리" shortLabel="운영" count={notificationCount}
          active={Boolean(activeService)}
          onClick={onServiceChange && (() => onServiceChange("assets"))} />
      </div>}
      <div className={styles.group}>
        <MenuItem label="나가기" onClick={onHome} />
      </div>
    </nav>
  </div>;
}
