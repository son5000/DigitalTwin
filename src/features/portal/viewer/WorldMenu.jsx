import { CloseIcon, GridViewIcon } from "@/components/icons/actionIcons";
import {
  AssetRegistryIcon,
  DetailPanelIcon,
  NavigationPanelIcon,
  NotificationCenterIcon,
  ProfileBadgeIcon,
  ProjectListIcon,
  ViewerSettingsIcon,
} from "./WorldMenuIcons";
import styles from "./ObservationPage.module.css";
import { SERVICE_TITLES } from "./operationsModel.js";

export default function WorldMenu({ open, onToggle, sidebarOpen, onSidebarToggle, detailOpen, onDetailToggle, activeService, onServiceChange, onHome, notificationCount = 0 }) {
  const serviceItem = (item) => ({
    ...item,
    active: activeService === item.id,
    action: () => {
      onServiceChange?.(activeService === item.id ? null : item.id);
    },
  });
  const panelItems = [
    { label: "좌측 탐색 패널", icon: NavigationPanelIcon, tone: "cyan", active: sidebarOpen, action: onSidebarToggle },
    { label: "우측 상세 패널", icon: DetailPanelIcon, tone: "violet", active: detailOpen, action: onDetailToggle },
  ];
  const assetItem = serviceItem({ id: "assets", label: "자산 관리", icon: AssetRegistryIcon, tone: "emerald" });
  const utilityItems = [
    { id: "notifications", label: `알림 ${notificationCount}개`, icon: NotificationCenterIcon, tone: "rose", badge: notificationCount },
    { id: "settings", label: SERVICE_TITLES.settings, icon: ViewerSettingsIcon, tone: "gold" },
    { id: "profile", label: "마이페이지", icon: ProfileBadgeIcon, tone: "magenta" },
    { label: "프로젝트 목록으로 돌아가기", icon: ProjectListIcon, tone: "slate", action: onHome },
  ].map((item) => item.id ? serviceItem(item) : item);
  const renderItem = ({ label, icon: Icon, tone, active, action, badge }) => <button key={label} type="button" className={styles.appIcon} data-viewer-action data-tone={tone} title={label} aria-label={label} aria-pressed={active} disabled={!action} onClick={action}>
    <Icon size={24} />{badge > 0 && <b className={styles.unreadBadge}>{badge}</b>}
  </button>;

  return <nav className={styles.worldMenu} aria-label="월드 도구">
    <button type="button" className={styles.appIcon} data-viewer-action data-tone="brand" title={open ? "월드 메뉴 닫기" : "월드 메뉴 열기"} aria-label={open ? "월드 메뉴 닫기" : "월드 메뉴 열기"} aria-expanded={open} aria-controls="world-menu-items" onClick={onToggle}>
      {open ? <CloseIcon size={24} /> : <GridViewIcon size={24} />}
    </button>
    <div id="world-menu-items" className={styles.worldMenuItems} hidden={!open}>
      {panelItems.map(renderItem)}
      {renderItem(assetItem)}
      {utilityItems.map(renderItem)}
    </div>
  </nav>;
}
