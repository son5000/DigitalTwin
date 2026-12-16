import { useId } from "react";
import { SERVICE_TITLES } from "./operationsModel.js";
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

export default function WorldMenu({ collapsed = false, onToggle, sidebarOpen, onSidebarToggle, detailOpen, onDetailToggle, activeService, onServiceChange, onHome, notificationCount = 0 }) {
  const menuId = useId();
  const toggleLabel = collapsed ? "월드 메뉴 펼치기" : "월드 메뉴 접기";
  const service = (id) => ({
    label: SERVICE_TITLES[id],
    active: activeService === id,
    onClick: () => onServiceChange(activeService === id ? null : id),
  });

  return <div className={styles.dock} data-camera-safe-ui="left">
    <button type="button" className={styles.handle} aria-expanded={!collapsed} aria-controls={menuId}
      aria-label={toggleLabel} title={toggleLabel} onClick={onToggle}>
      <svg width="16" height="32" viewBox="0 0 16 32" fill="none" aria-hidden="true">
        <path d="M5 4l6 12-6 12" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </button>
    <nav id={menuId} className={styles.menu} aria-label="월드 도구" inert={collapsed}>
      <div className={styles.group} role="group" aria-label="관측 화면">
        <MenuItem label="구조 탐색" shortLabel="탐색"
          title="구조 탐색 · 왼쪽 패널" active={sidebarOpen} onClick={onSidebarToggle} />
        <MenuItem label="상세 정보" shortLabel="상세"
          title="상세 정보 · 오른쪽 패널" active={detailOpen} onClick={onDetailToggle} />
      </div>
      <div className={styles.group} role="group" aria-label="운영 관리">
        <MenuItem {...service("assets")} shortLabel="자산" />
        <MenuItem {...service("notifications")} shortLabel="알림" count={notificationCount} />
      </div>
      <div className={styles.group} role="group" aria-label="설정과 계정">
        <MenuItem {...service("settings")} />
        <MenuItem {...service("profile")} shortLabel="내 정보" title="마이페이지 · 내 정보" />
      </div>
      <div className={styles.group}>
        <MenuItem label="프로젝트 목록" shortLabel="목록으로"
          title="프로젝트 목록으로 돌아가기" onClick={onHome} />
      </div>
    </nav>
  </div>;
}
