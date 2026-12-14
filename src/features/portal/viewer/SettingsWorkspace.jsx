import { useState } from "react";
import { EditIcon } from "@/components/icons";
import { navigateTo } from "../../customAssets/core/customAssetNavigation";
import styles from "./SettingsWorkspace.module.css";
import formStyles from "./ViewerOperationsPage.module.css";

function ViewerSettingsSection({ settings, onSave, onDirtyChange }) {
  async function submit(event) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const preferences = {
      theme: fields.get("theme"),
      viewMode: fields.get("viewMode") || settings.viewMode || "3D",
      movementEnabled: settings.onMovementToggle ? fields.has("movementEnabled") : settings.movementEnabled,
    };
    if (await onSave((current) => ({ ...current, preferences }))) {
      settings.onThemeChange(preferences.theme);
      settings.onViewModeChange?.(preferences.viewMode);
      settings.onMovementToggle?.(preferences.movementEnabled);
    }
  }

  return <>
    <section className={styles.group} aria-labelledby="viewer-display-settings-title">
      <h3 id="viewer-display-settings-title">화면 표시와 동작</h3>
      <p className={formStyles.hint}>이 브라우저의 프로젝트별 보기 설정입니다. 같은 브라우저를 쓰는 사용자는 설정을 공유합니다.</p>
      <form className={formStyles.form} onChange={() => onDirtyChange(true)} onSubmit={submit}>
        <label className={formStyles.field}><span>화면 테마</span><select name="theme" defaultValue={settings.theme} required>
          <option value="light">라이트</option><option value="dark">다크</option>
        </select></label>
        {settings.onViewModeChange && <label className={formStyles.field}><span>기본 월드 표시</span><select name="viewMode" defaultValue={settings.viewMode} required>
          <option value="3D">3D 월드</option><option value="2D">2D 도면</option>
        </select></label>}
        {settings.onMovementToggle && <label className={formStyles.check}><input type="checkbox" name="movementEnabled" defaultChecked={settings.movementEnabled} /> 차량·사람 이동 애니메이션</label>}
        <div className={formStyles.actions}><button className={formStyles.primary} type="submit">뷰어 설정 저장 및 적용</button></div>
      </form>
    </section>
    {settings.viewerLinks && <section className={styles.group} aria-labelledby="viewer-sharing-settings-title">
      <h3 id="viewer-sharing-settings-title">관제 화면 링크 공유</h3>{settings.viewerLinks}
    </section>}
  </>;
}

// Add future categories here with their own panel and persistence rules.
const SETTINGS_SECTIONS = [
  { id: "viewer", title: "뷰어 설정", description: "화면 표시, 이동 효과, 링크 공유", Component: ViewerSettingsSection },
];

export default function SettingsWorkspace({ settings, onSave, onDirtyChange, onBeforeNavigate }) {
  const [sectionId, setSectionId] = useState("viewer");
  const section = SETTINGS_SECTIONS.find((item) => item.id === sectionId) || SETTINGS_SECTIONS[0];
  const Panel = section.Component;
  return <div className={styles.workspace}>
    <nav className={styles.categories} aria-label="설정 카테고리">
      <p className={styles.categoryLabel}>설정 항목</p>
      {SETTINGS_SECTIONS.map((item) => <button type="button" key={item.id} aria-current={section.id === item.id ? "true" : undefined}
        aria-controls="settings-category-content" onClick={() => { if (item.id !== section.id) onBeforeNavigate(() => setSectionId(item.id)); }}>
        <span>{item.title}</span><small>{item.description}</small>
      </button>)}
    </nav>
    <section id="settings-category-content" className={styles.panel} aria-labelledby="settings-category-title">
      <header className={styles.heading}>
        <div><h2 id="settings-category-title">{section.title}</h2><p>{section.description}</p></div>
        {settings.editorHref && <button type="button" className={formStyles.navigationAction} onClick={() => onBeforeNavigate(() => navigateTo(settings.editorHref))}>
          <EditIcon size={16} /> 프로젝트 편집
        </button>}
      </header>
      <Panel key={section.id} settings={settings} onSave={onSave} onDirtyChange={onDirtyChange} />
    </section>
  </div>;
}
