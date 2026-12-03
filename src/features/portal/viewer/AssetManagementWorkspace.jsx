import { useEffect, useRef, useState } from "react";
import { CloseIcon } from "@/components/icons/actionIcons";
import { ASSET_STATUSES, SERVICE_TITLES } from "./operationsModel.js";
import { ASSET_TABS, getAssetContext, operationsForAsset, PRIMARY_SERVICES } from "./assetOperations.js";
import styles from "./ViewerOperationsPage.module.css";
import OperationsStatus from "./OperationsStatus.jsx";

const recent = (items) => [...items].sort((a, b) => (Date.parse(b.updatedAt || b.createdAt) || 0) - (Date.parse(a.updatedAt || a.createdAt) || 0)).slice(0, 3);
const value = (text) => text || "미등록";
const ASSET_VISIBLE_ROWS = 5;

function AssetOverview({ asset, data, onTab }) {
  const contacts = data.people.filter((person) => !person.archived);
  const pending = data.tickets.filter((item) => item.status !== "완료");
  const alerts = data.notifications.filter((item) => item.status === "미확인");
  return <div className={styles.assetOverview}>
    <div className={styles.metrics}>
      <button type="button" onClick={() => onTab("tickets")}><span>미완료 접수</span><strong>{pending.length}<small>건</small></strong></button>
      <button type="button" onClick={() => onTab("people")}><span>담당자·AS센터</span><strong>{contacts.length}<small>개</small></strong></button>
      <button type="button" onClick={() => onTab("reports")}><span>운영 보고서</span><strong>{data.reports.length}<small>건</small></strong></button>
    </div>
    <div className={styles.dashboardGrid}>
      <section className={styles.dashboardCard} aria-label="자산 기본 정보">
        <div className={styles.cardHeading}><h3>자산 정보</h3><button type="button" onClick={() => onTab("info")}>편집</button></div>
        <dl className={styles.assetFacts}>
          <div><dt>관리 번호</dt><dd>{value(asset.code)}</dd></div><div><dt>제조사 / 모델</dt><dd>{value(asset.model)}</dd></div>
          <div><dt>설치 위치</dt><dd>{value(asset.location)}</dd></div><div><dt>다음 점검일</dt><dd>{value(asset.inspectionDate)}</dd></div>
          <div><dt>보증 만료일</dt><dd>{value(asset.warrantyDate)}</dd></div>
        </dl>
        {asset.note && <p className={styles.assetNote}>{asset.note}</p>}
        <p className={styles.hint}>상태와 점검 일정은 관리대장에 기록한 정보입니다.</p>
      </section>
      <section className={styles.dashboardCard} aria-label="연결된 담당자와 AS센터">
        <div className={styles.cardHeading}><h3>담당자·AS센터</h3><button type="button" onClick={() => onTab("people")}>관리</button></div>
        {contacts.length ? contacts.slice(0, 3).map((person) => <button type="button" className={styles.summaryRow} key={person.id} onClick={() => onTab("people", person)}>
          <span><span>{person.name}</span><small>{person.kind} · {person.company || "소속 미등록"}</small></span><span>{person.phone || "연락처 미등록"}</span>
        </button>) : <p className={styles.hint}>연결된 담당자나 AS센터가 없습니다. 기존 연락처를 연결하거나 새로 등록하세요.</p>}
      </section>
      <section className={styles.dashboardCard} aria-label="최근 고장 정비 접수">
        <div className={styles.cardHeading}><h3>최근 접수</h3><button type="button" onClick={() => onTab("tickets", { assetId: asset.id, managerId: asset.managerId, centerId: asset.centerId })}>접수</button></div>
        {data.tickets.length ? recent(data.tickets).map((item) => <button type="button" className={styles.summaryRow} key={item.id} onClick={() => onTab("tickets", item)}>
          <span><span>{item.title}</span><small>{item.priority} · {item.dueDate ? `예정 ${item.dueDate}` : "일정 미지정"}</small></span><span>{item.status}</span>
        </button>) : <p className={styles.hint}>이 자산에 등록된 접수가 없습니다.</p>}
      </section>
      <section className={styles.dashboardCard} aria-label="자산 알림 현황">
        <div className={styles.cardHeading}><h3>미확인 알림 <span>{alerts.length}건</span></h3></div>
        {alerts.length ? recent(alerts).map((item) => <div className={styles.summaryRow} key={item.id}><span><span>{item.title}</span><small>{item.message}</small></span></div>) : <p className={styles.hint}>이 자산에 연결된 미확인 알림이 없습니다.</p>}
        <p className={styles.hint}>자산이 지정된 알림만 표시합니다.</p>
      </section>
    </div>
  </div>;
}

export default function AssetManagementWorkspace({ active, initialRecord, operations, assets, projectName, onNavigate, onClose, onLocate, ContentComponent, contentProps }) {
  const headingRef = useRef(null), draftRef = useRef(false);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("");
  const [sort, setSort] = useState("name");
  const [creating, setCreating] = useState(false);
  const [formVersion, setFormVersion] = useState(0);
  const context = getAssetContext(window.location.search, active);
  const asset = assets.find((item) => item.id === context.assetId || item.sourceId && item.sourceId === context.assetId);
  const scoped = operationsForAsset(operations.data, asset);
  const filtered = assets.filter((item) => `${item.name} ${item.code || ""} ${item.location || ""}`.toLocaleLowerCase().includes(query.toLocaleLowerCase()) && (!filter || item.status === filter))
    .sort((a, b) => sort === "name" ? a.name.localeCompare(b.name, "ko") : (Date.parse(b.updatedAt || b.createdAt) || 0) - (Date.parse(a.updatedAt || a.createdAt) || 0));
  useEffect(() => {
    headingRef.current?.focus();
    const protect = (event) => { if (draftRef.current) { event.preventDefault(); event.returnValue = ""; } };
    window.addEventListener("beforeunload", protect);
    return () => window.removeEventListener("beforeunload", protect);
  }, []);
  function leave(action) {
    if (operations.saving) return;
    if (draftRef.current && !window.confirm("저장하지 않은 입력을 버리고 이동하시겠습니까?")) return;
    draftRef.current = false; action();
  }
  function onDirtyChange(dirty) { draftRef.current = dirty; }
  function selectAsset(id) {
    leave(() => { setCreating(false); onNavigate("assets", null, { assetId: id, tab: "overview" }); });
  }
  function selectTab(tab, record = null) {
    leave(() => { setCreating(false); onNavigate("assets", record, { assetId: asset?.id || "", tab }); });
  }
  const section = context.tab === "info" ? "assets" : context.tab;
  return <main className={styles.page} aria-labelledby="operations-title">
    <header className={styles.header}><div><span>{projectName}</span><h1 ref={headingRef} tabIndex={-1} id="operations-title">자산 관리</h1></div><button type="button" data-viewer-action onClick={() => leave(onClose)} aria-label="관리 페이지 닫고 월드로 돌아가기"><CloseIcon size={20} /> 월드로 돌아가기</button></header>
    <nav className={styles.navigation} aria-label="운영 관리 메뉴">{PRIMARY_SERVICES.map((id) => <button type="button" key={id} aria-current={id === "assets" ? "page" : undefined} onClick={() => leave(() => onNavigate(id))}>{SERVICE_TITLES[id]}</button>)}</nav>
    <div className={styles.content}>
      <OperationsStatus operations={operations} onReload={() => leave(async () => { if (await operations.reload()) setFormVersion((value) => value + 1); })} />
      <fieldset key={formVersion} className={styles.operationFields} disabled={operations.loading || operations.saving || !operations.ready} aria-busy={operations.loading || operations.saving}>
      <div className={styles.assetToolbar}>
        <label className={`${styles.field} ${styles.mobileAssetChoice}`}><span>자산 선택</span><select aria-label="자산 선택" value={asset?.id || ""} onChange={(event) => selectAsset(event.target.value)}><option value="">전체 자산</option>{assets.map((item) => <option key={item.id} value={item.id}>{item.name} · {item.location || "위치 미등록"}</option>)}</select></label>
        <button type="button" onClick={() => leave(() => { setCreating(true); })}>자산 등록</button>
      </div>
      <div className={styles.assetWorkspace}>
        <section className={styles.assetSelector} aria-label="자산 목록">
          <div className={styles.cardHeading}><div className={styles.assetListHeading}><h2>자산 목록</h2><span className={styles.assetCount} aria-label={`전체 자산 ${assets.length}개`}>{assets.length}개</span></div><button type="button" onClick={() => selectAsset("")}>전체 기록</button></div>
          <label className={styles.field}><span>자산 검색</span><input placeholder="자산명, 관리 번호, 위치" value={query} onChange={(event) => setQuery(event.target.value)} /></label>
          <div className={styles.assetFilters}>
            <label className={styles.field}><span>관리 상태</span><select aria-label="관리 상태" value={filter} onChange={(event) => setFilter(event.target.value)}><option value="">전체</option>{ASSET_STATUSES.map((status) => <option key={status}>{status}</option>)}</select></label>
            <label className={styles.field}><span>자산 정렬</span><select aria-label="자산 정렬" value={sort} onChange={(event) => setSort(event.target.value)}><option value="name">이름순</option><option value="newest">최근 수정순</option></select></label>
          </div>
          <div className={styles.assetChoices} data-scrollable={filtered.length > ASSET_VISIBLE_ROWS} style={{ "--asset-visible-rows": ASSET_VISIBLE_ROWS }}>{filtered.map((item) => <button key={item.id} type="button" title={`${item.name} · ${item.location || "위치 미등록"}`} aria-pressed={!creating && asset?.id === item.id} onClick={() => selectAsset(item.id)}>
            <span>{item.name}</span><small>{item.location || "위치 미등록"}</small><small>{item.status}{item.missing ? " · 월드에서 제거됨" : ""}</small>
          </button>)}{!filtered.length && <p className={styles.hint}>조건에 맞는 자산이 없습니다.</p>}</div>
        </section>
        <section className={styles.assetMain} aria-label="자산 관리 상세">
          {creating ? <><h2>자산 등록</h2><ContentComponent {...contentProps} embedded key="new-asset" active="assets" initialRecord={{}} singleRecord onDirtyChange={onDirtyChange}
            onSaved={(record) => { setCreating(false); onNavigate("assets", null, { assetId: record.id, tab: "overview" }); }} onCancel={() => setCreating(false)} /></>
            : context.assetId && !asset ? <div className={styles.empty}>선택한 자산을 찾을 수 없습니다.<button type="button" onClick={() => selectAsset("")}>자산 목록 보기</button></div>
              : <>
                <div className={styles.assetHeading}><div><p>{asset ? "선택 자산" : "전체 자산"}</p><h2>{asset?.name || "자산을 선택하세요"}</h2><span>{asset?.location || "자산별 현황과 관리 정보를 확인할 수 있습니다."}</span></div>
                  {asset && <div className={styles.assetHeadingActions}><span className={styles.assetStatus}>{asset.status}</span>{asset.worldKey && !asset.missing && onLocate && <button type="button" onClick={() => leave(() => onLocate(asset.worldKey))}>뷰어에서 보기</button>}</div>}
                </div>
                {asset?.missing && <p role="status" className={styles.hint}>월드에서 제거된 자산입니다. 기존 관리 기록은 유지됩니다.</p>}
                <nav className={styles.assetTabs} aria-label="자산 관리 하위 메뉴">{Object.entries(ASSET_TABS).map(([id, label]) => <button type="button" key={id} disabled={id === "info" && !asset} aria-current={context.tab === id ? "page" : undefined} onClick={() => selectTab(id)}>{label}</button>)}</nav>
                {context.tab === "overview" ? asset ? <AssetOverview asset={asset} data={scoped} onTab={selectTab} /> : <div className={styles.empty}>자산을 선택하면 현황·담당자·접수·보고서가 해당 자산 기준으로 표시됩니다.<br />연결되지 않은 기존 기록은 위 하위 메뉴에서 전체 목록으로 확인할 수 있습니다.</div>
                  : context.tab === "info" && !asset ? <p className={styles.empty}>정보를 편집할 자산을 선택하세요.</p>
                    : <ContentComponent {...contentProps} embedded key={`${asset?.id || "all"}:${context.tab}:${initialRecord?.id || (initialRecord ? "draft" : "list")}`} active={section} assetContext={asset} singleRecord={section === "assets"} initialRecord={section === "assets" ? asset : initialRecord} onDirtyChange={onDirtyChange} onCancel={section === "assets" ? () => selectTab("overview") : undefined} />}
              </>}
        </section>
      </div>
      </fieldset>
    </div>
  </main>;
}
