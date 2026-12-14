import { useEffect, useRef, useState } from "react";
import { ArrowLeftIcon } from "@/components/icons/actionIcons";
import { ASSET_STATUSES, createOperationsReport, PRIORITIES, reportCsv, saveOperationRecord, SERVICE_TITLES, TICKET_STATUSES, updateNotification } from "./operationsModel.js";
import AssetManagementWorkspace from "./AssetManagementWorkspace.jsx";
import { notificationPeriod, notificationTime } from "./notificationPeriod.js";
import OperationsStatus from "./OperationsStatus.jsx";
import SettingsWorkspace from "./SettingsWorkspace.jsx";
import { ASSET_SERVICES, belongsToAsset, operationsForAsset, PRIMARY_SERVICES } from "./assetOperations.js";
import styles from "./ViewerOperationsPage.module.css";

const notificationStatuses = ["미확인", "확인", "종결"];
const dateText = (value, options) => value && !Number.isNaN(Date.parse(value)) ? new Date(value).toLocaleString("ko-KR", options) : "—";
function Field({ label, children, ...props }) {
  return <label className={styles.field}><span>{label}</span>{children || <input {...props} />}</label>;
}
function Choices({ label, name, value = "", items, required = false, multiple = false }) {
  const values = multiple ? value : value ? [value] : [];
  const missing = values.filter((entry) => !items.some((item) => (item.id ?? item) === entry));
  return <Field label={label}><select name={name} aria-label={label} defaultValue={value} required={required} multiple={multiple}>
    {!multiple && <option value="">선택 안 함</option>}
    {missing.map((entry) => <option key={entry} value={entry}>이전 연결 정보 (현재 목록에 없음)</option>)}
    {items.map((item) => <option key={item.id ?? item} value={item.id ?? item}>{item.name ?? item}</option>)}
  </select></Field>;
}
function History({ items = [] }) {
  return items.length > 0 && <details className={styles.history}><summary>변경 이력 · {items.length}건</summary><ol>{[...items].reverse().map((item, index) => <li key={`${item.at}-${index}`}><strong>{item.action}</strong><span>{dateText(item.at)} · {item.actor}</span>{item.note && <p>{item.note}</p>}</li>)}</ol></details>;
}
function download(text, filename, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = document.createElement("a"); link.href = url; link.download = filename; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function ViewerOperationsPage(props) {
  if (ASSET_SERVICES.includes(props.active)) return <AssetManagementWorkspace {...props} ContentComponent={OperationsContent} contentProps={props} />;
  return <OperationsContent {...props} />;
}

function OperationsContent({ active, initialRecord = null, onClose, onNavigate, operations, assets, locations, projectName, onLocate, settings, operatorName, embedded = false, assetContext = null, singleRecord = false, onDirtyChange, onSaved, onCancel }) {
  const headingRef = useRef(null);
  const dirtyRef = useRef(false);

  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("");
  const [period, setPeriod] = useState(embedded ? "30" : "1");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [notificationAsset, setNotificationAsset] = useState("");
  const [sort, setSort] = useState("newest");
  const [editing, setEditing] = useState(() => initialRecord && !initialRecord.id && assetContext && active === "tickets" ? { locationId: assetContext.locationId, managerId: assetContext.managerId, centerId: assetContext.centerId, ...initialRecord, assetId: assetContext.id } : initialRecord);
  const [notice, setNotice] = useState("");
  const [formVersion, setFormVersion] = useState(0);
  const { data, change, error } = operations;
  const actor = data.profile.name || operatorName || "운영자";
  useEffect(() => {
    headingRef.current?.focus();
    const protectDraft = (event) => {
      if (!dirtyRef.current) return;
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", protectDraft);
    return () => window.removeEventListener("beforeunload", protectDraft);
  }, []);
  function markDirty(dirty) { dirtyRef.current = dirty; onDirtyChange?.(dirty); }
  function leave(action) {
    if (operations.saving) return;
    if (dirtyRef.current && !window.confirm("저장하지 않은 입력을 버리고 이동하시겠습니까?")) return;
    markDirty(false); action();
  }
  async function persist(update, message = "저장했습니다.") {
    setNotice("");
    const ok = await change(update);
    if (ok) { markDirty(false); setEditing(null); setNotice(message); }
    return ok;
  }
  const people = data.people.filter((item) => !item.archived);
  const targets = [...locations, ...assets.map((item) => ({ id: item.id, name: `${item.name} · ${item.location || "위치 미지정"}` }))];
  const scoped = operationsForAsset(data, assetContext);
  const collection = { assets, people: scoped.people, tickets: scoped.tickets, notifications: scoped.notifications, reports: scoped.reports }[active] ?? [];
  const assetByKey = new Map();
  if (active === "notifications") {
    for (const asset of assets) {
      for (const key of [asset.id, asset.worldKey, asset.sourceId]) if (key) assetByKey.set(key, asset);
    }
  }
  const ownerOf = (item) => assetByKey.get(item.assetId || item.equipmentId);
  const notificationScope = active === "notifications" && notificationAsset
    ? collection.filter((item) => (ownerOf(item)?.id ?? "__unassigned") === notificationAsset)
    : collection;
  const withinPeriod = notificationPeriod(period, from, to);
  const periodError = period === "custom" && (!from || !to ? "시작일과 종료일을 선택하세요." : from > to ? "종료일은 시작일 이후로 선택하세요." : "");
  const periodRecords = active === "notifications" ? notificationScope.filter((item) =>
    period === "open" ? item.status !== "종결" : withinPeriod(Date.parse(notificationTime(item)))) : collection;
  const recordTime = active === "notifications" ? notificationTime : (item) => item.createdAt;
  const filtered = periodRecords.filter((item) => {
    const matches = `${item.name || item.title} ${item.location ?? ""} ${item.company ?? ""} ${item.description ?? item.message ?? ""} ${item.assetName ?? ""} ${active === "notifications" ? ownerOf(item)?.name ?? "" : ""} ${item.locationName ?? ""}`.toLocaleLowerCase().includes(query.toLocaleLowerCase());
    return matches && (!filter || (active === "people" ? item.archived ? "중지" : item.kind : active === "reports" ? "" : item.status) === filter);
  }).sort((a, b) => sort === "name" ? (a.name || a.title).localeCompare(b.name || b.title, "ko")
    : sort === "priority" ? PRIORITIES.indexOf(a.priority || "보통") - PRIORITIES.indexOf(b.priority || "보통")
      : (sort === "oldest" ? 1 : -1) * ((Date.parse(recordTime(a)) || 0) - (Date.parse(recordTime(b)) || 0)));
  const filterItems = { assets: ASSET_STATUSES, people: ["담당자", "AS센터", "중지"], tickets: TICKET_STATUSES, notifications: notificationStatuses }[active];
  function edit(item) { leave(() => { setEditing(item); setNotice(""); }); }
  async function submitRecord(event) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    const fields = Object.fromEntries(values);
    Object.keys(fields).forEach((key) => { if (typeof fields[key] === "string") fields[key] = fields[key].trim(); });
    if (active === "people") { fields.targets = values.getAll("targets"); fields.archived = values.has("archived"); }
    if (active === "tickets" && assetContext) fields.assetId = assetContext.id;
    const source = assets.find((item) => item.id === fields.assetId);
    if (active === "tickets") {
      fields.assetName = source?.name || "";
      fields.locationId = fields.locationId || source?.locationId || "";
      fields.locationName = locations.find((item) => item.id === fields.locationId)?.name || source?.location || "";
    }
    let saved;
    const ok = await persist((current) => {
      const next = saveOperationRecord(current, active, { ...selected, ...fields }, actor);
      saved = next[active].find((item) => item.id === selected.id) || next[active].at(-1);
      return next;
    });
    if (ok) onSaved?.(ok[active].find((item) => item.id === saved.id) || saved);
  }
  const selected = singleRecord && assetContext ? assetContext : editing?.id ? collection.find((item) => item.id === editing.id) : editing;
  const newRecord = active === "people" && assetContext ? { targets: [assetContext.id] }
    : active === "tickets" && assetContext ? { assetId: assetContext.id, locationId: assetContext.locationId, managerId: assetContext.managerId, centerId: assetContext.centerId } : {};
  const closedTickets = data.tickets.filter((item) => item.status === "완료").length;
  const Container = embedded ? "section" : "main";
  return <Container className={embedded ? `${styles.embedded} ${singleRecord ? styles.singleRecord : ""}` : styles.page} aria-label={embedded ? SERVICE_TITLES[active] : undefined} aria-labelledby={embedded ? undefined : "operations-title"}>
    {!embedded && <>
    <header className={styles.header}><div><span>{projectName} · 운영 워크스페이스</span><h1 ref={headingRef} tabIndex={-1} id="operations-title">{SERVICE_TITLES[active]}</h1></div><button type="button" className={styles.navigationAction} onClick={() => leave(onClose)} aria-label="관리 페이지 닫고 월드로 돌아가기"><ArrowLeftIcon size={16} /> 월드로 돌아가기</button></header>
    <nav className={styles.navigation} aria-label="운영 관리 메뉴">{PRIMARY_SERVICES.map((id) => <button type="button" key={id} aria-current={active === id ? "page" : undefined} onClick={() => leave(() => onNavigate(id))}>{SERVICE_TITLES[id]}</button>)}</nav>
    </>}
    <div className={styles.content}>
      {!embedded && <OperationsStatus operations={operations} onReload={() => leave(async () => { if (await operations.reload()) { setEditing(null); setFormVersion((value) => value + 1); setNotice(""); } })} />}
      {(notice || embedded && error) && <p role={error ? "alert" : "status"} className={styles.notice}>{error || notice}</p>}
      <fieldset key={formVersion} className={styles.operationFields} disabled={operations.saving || operations.loading || active !== "settings" && !operations.ready} aria-busy={operations.saving || operations.loading}>
      {["assets", "people", "tickets", "reports", "notifications"].includes(active) && <>
        {active === "notifications" && <div className={embedded ? styles.metrics : styles.notificationCenterMetrics} aria-label="알림 처리 현황">{notificationStatuses.map((status) => <div key={status}><span>{status} 알림</span><strong>{periodError ? "—" : periodRecords.filter((item) => item.status === status).length}<small>건</small></strong></div>)}</div>}
        {!embedded && active !== "notifications" && <div className={styles.metrics}><div><span>등록 자산</span><strong>{assets.length}</strong></div><div><span>미완료 접수</span><strong>{data.tickets.length - closedTickets}</strong></div><div><span>미확인 알림</span><strong>{data.notifications.filter((item) => item.status === "미확인").length}</strong></div></div>}
        {active === "people" && assetContext && <div className={styles.contactContext}><p className={styles.hint}>이 자산과 설치 위치에 연결된 연락처입니다. 여러 자산이 공유하는 연락처를 수정하면 해당 자산에도 반영됩니다.</p><button type="button" onClick={() => leave(() => onNavigate("assets", null, { assetId: assetContext.id, tab: "info" }))}>기존 연락처 연결</button></div>}
        {!singleRecord && <div className={styles.controls}><Field label="검색" placeholder="이름, 위치 또는 내용 검색" value={query} onChange={(event) => setQuery(event.target.value)} />
          {active === "notifications" && !embedded && <Field label="설비"><select value={notificationAsset} onChange={(event) => leave(() => { setNotificationAsset(event.target.value); setEditing(null); })}><option value="">전체 설비</option>{assets.map((asset) => <option key={asset.id} value={asset.id}>{asset.name}{asset.location ? ` · ${asset.location}` : ""}</option>)}<option value="__unassigned">연결된 설비 없음</option></select></Field>}
          {active === "notifications" && <>
            <Field label="발생 기간"><select value={period} onChange={(event) => leave(() => { setPeriod(event.target.value); setEditing(null); })}>
              <option value="1">최근 24시간</option><option value="7">최근 7일</option><option value="30">최근 30일</option>
              <option value="6months">최근 6개월</option><option value="custom">기간 지정</option><option value="all">전체 기간</option>
              <option value="open">전체 기간 · 미종결</option>
            </select></Field>
            {period === "custom" && <>
              <Field label="시작일 (한국시간)"><input type="date" value={from} max={to || undefined} onChange={(event) => leave(() => { setFrom(event.target.value); setEditing(null); })} /></Field>
              <Field label="종료일 (한국시간)"><input type="date" value={to} min={from || undefined} onChange={(event) => leave(() => { setTo(event.target.value); setEditing(null); })} /></Field>
            </>}
          </>}
          {filterItems && <Field label="상태 필터"><select value={filter} onChange={(event) => setFilter(event.target.value)}><option value="">전체</option>{filterItems.map((item) => <option key={item}>{item}</option>)}</select></Field>}
          <Field label="정렬"><select value={sort} onChange={(event) => setSort(event.target.value)}><option value="newest">최신순</option><option value="oldest">오래된순</option><option value="name">이름순</option>{active === "tickets" && <option value="priority">우선순위</option>}</select></Field>
          {active !== "notifications" && <button className={styles.primary} type="button" onClick={() => edit(newRecord)}>{active === "reports" ? "보고서 생성" : active === "tickets" ? "고장 접수" : "신규 등록"}</button>}
        </div>}
        <div className={styles.split}>
          {!singleRecord && <section aria-label={`${SERVICE_TITLES[active]} 목록`} className={styles.list}><p className={styles.count}>{filtered.length}건 · 항목을 선택해 상세 내용을 확인하세요.</p>
            {!filtered.length && <div className={styles.empty}>표시할 항목이 없습니다.{active !== "notifications" ? " 신규 등록하거나 검색 조건을 변경하세요." : periodError || " 현재 조건에 해당하는 알림이 없습니다."}</div>}
            {filtered.map((item) => <button type="button" key={item.id} className={styles.record} aria-pressed={selected?.id === item.id} onClick={() => edit(item)}>
              <span><strong>{item.name || item.title}</strong><small>{active === "notifications" ? [!embedded && (ownerOf(item)?.name || "연결된 설비 없음"), item.message].filter(Boolean).join(" · ") : item.location || item.company || item.assetName || item.message || `${item.from} ~ ${item.to}`}</small></span>
              <span className={styles.recordMeta}><b>{item.archived ? "중지" : item.status || item.kind || "저장됨"}</b><small>{active === "notifications" ? dateText(notificationTime(item), { timeZone: "Asia/Seoul" }) : item.priority || dateText(item.createdAt)}</small>{item.missing && <small>월드에서 제거된 자산</small>}</span>
            </button>)}
          </section>}
          <section className={styles.detail} aria-label="항목 상세">
            {!selected ? <div className={styles.empty}>{active === "notifications" ? "알림을 선택하면 처리 상태와 이력을 확인할 수 있습니다." : "목록에서 항목을 선택하거나 새로 등록하세요."}</div> : <>
              <h2>{selected.name || selected.title || `${SERVICE_TITLES[active]} 등록`}</h2>
              {["assets", "people", "tickets"].includes(active) && <form key={selected.id || "new"} onSubmit={submitRecord} onChange={() => markDirty(true)} className={styles.form}>
                {active === "assets" && <>
                  <Field label="자산명 *" name="name" required maxLength={120} defaultValue={selected.name} readOnly={Boolean(selected.worldKey)} />
                  {selected.worldKey ? <p className={styles.hint}>월드 위치: {selected.location} · 이름과 위치는 에디터에서 수정합니다.</p> : <Field label="설치 위치" name="location" defaultValue={selected.location} maxLength={160} />}
                  <Field label="관리 번호" name="code" defaultValue={selected.code} maxLength={80} /><Field label="제조사 / 모델" name="model" defaultValue={selected.model} maxLength={120} />
                  <Choices label="운영 상태 *" name="status" value={selected.status || "정상"} items={ASSET_STATUSES} required />
                  <Choices label="담당자" name="managerId" value={selected.managerId} items={people.filter((item) => item.kind === "담당자")} />
                  <Choices label="AS센터" name="centerId" value={selected.centerId} items={people.filter((item) => item.kind === "AS센터")} />
                  <Field label="다음 점검일" type="date" name="inspectionDate" defaultValue={selected.inspectionDate} /><Field label="보증 만료일" type="date" name="warrantyDate" defaultValue={selected.warrantyDate} />
                  <Field label="관리 메모"><textarea name="note" defaultValue={selected.note} maxLength={4000} /></Field>
                  <button type="button" onClick={() => leave(() => onNavigate("tickets", { assetId: selected.id, assetName: selected.name, locationId: selected.locationId, managerId: selected.managerId, centerId: selected.centerId, title: `${selected.name} 점검 요청` }))} disabled={!selected.id}>이 자산으로 고장·정비 접수</button>
                  {selected.worldKey && !selected.missing && onLocate && <button type="button" onClick={() => leave(() => onLocate(selected.worldKey))}>뷰어에서 보기</button>}
                </>}
                {active === "people" && <>
                  <Choices label="유형 *" name="kind" value={selected.kind || "담당자"} items={["담당자", "AS센터"]} required />
                  <Field label="담당자 / 센터명 *" name="name" defaultValue={selected.name} required maxLength={120} />
                  <Field label="소속 / 회사" name="company" defaultValue={selected.company} maxLength={120} /><Field label="직무 / 담당 업무" name="role" defaultValue={selected.role} maxLength={120} />
                  <Field label="연락처" name="phone" type="tel" defaultValue={selected.phone} maxLength={60} /><Field label="이메일" name="email" type="email" defaultValue={selected.email} maxLength={160} />
                  <Field label="근무 / 대응 시간" name="hours" defaultValue={selected.hours} placeholder="평일 09:00~18:00 / 긴급 대응 번호" maxLength={160} />
                  <Choices label="담당 설비·위치 (Ctrl 또는 ⌘로 여러 항목 선택)" name="targets" value={selected.targets || []} items={targets} multiple />
                  {selected.targets?.length > 0 && <p className={styles.hint}>현재 담당: {selected.targets.map((id) => targets.find((item) => item.id === id)?.name || "현재 월드에 없는 대상").join(", ")}</p>}
                  <Field label="업무 메모"><textarea name="note" defaultValue={selected.note} maxLength={4000} /></Field>
                  <label className={styles.check}><input type="checkbox" name="archived" value="true" defaultChecked={selected.archived} /> 사용 중지 (기존 이력 보존)</label>
                </>}
                {active === "tickets" && <>
                  <Field label="접수 제목 *" name="title" defaultValue={selected.title} required maxLength={160} />
                  {assetContext ? <p className={styles.hint}>대상 자산: {assetContext.name} · {assetContext.location || "위치 미등록"}</p> : <Choices label="대상 설비 (설비 또는 위치 필수)" name="assetId" value={selected.assetId} items={assets} />}
                  <Choices label="발생 위치" name="locationId" value={selected.locationId} items={locations} />
                  <Choices label="우선순위 *" name="priority" value={selected.priority || "보통"} items={PRIORITIES} required />
                  <Choices label="상태 *" name="status" value={selected.status || "접수"} items={TICKET_STATUSES} required />
                  <Choices label="처리 담당자" name="managerId" value={selected.managerId} items={people.filter((item) => item.kind === "담당자")} />
                  <Choices label="AS센터" name="centerId" value={selected.centerId} items={people.filter((item) => item.kind === "AS센터")} />
                  <Field label="처리 예정일" name="dueDate" type="date" defaultValue={selected.dueDate} />
                  <Field label="증상 / 요청 내용 *"><textarea name="description" defaultValue={selected.description} required maxLength={4000} /></Field>
                  <Field label="조치 내용 (완료 시 필수)"><textarea name="resolution" defaultValue={selected.resolution} maxLength={4000} /></Field>
                  {selected.assetId && onLocate && assets.find((item) => item.id === selected.assetId && item.worldKey && !item.missing) && <button type="button" onClick={() => leave(() => onLocate(assets.find((item) => item.id === selected.assetId).worldKey))}>뷰어에서 보기</button>}
                </>}
                <div className={styles.actions}><button className={styles.primary} type="submit">저장</button><button type="button" onClick={() => leave(() => onCancel ? onCancel() : setEditing(null))}>취소</button></div>
              </form>}
              {active === "notifications" && <>
                <p>{selected.message}</p><p className={styles.hint}>수신: {dateText(selected.createdAt)} · {selected.severity} · {selected.status}</p>
                <button type="button" onClick={() => leave(() => onNavigate("tickets", { title: selected.title, description: selected.message, notificationId: selected.id, assetId: assets.find((asset) => belongsToAsset(selected, asset))?.id || "" }))}>이 알림으로 고장 접수</button>
                <form key={selected.id} className={styles.form} onChange={() => markDirty(true)} onSubmit={(event) => { event.preventDefault(); const fields = new FormData(event.currentTarget); persist((current) => updateNotification(current, selected.id, fields.get("status"), actor, fields.get("note"))); }}>
                  <Choices label="처리 상태" name="status" value={selected.status} items={notificationStatuses} required /><Field label="처리 메모 (종결 시 필수)"><textarea name="note" maxLength={2000} /></Field><button className={styles.primary} type="submit">처리 이력 저장</button>
                </form>
              </>}
              {active === "reports" && (selected.id ? <>
                <p className={styles.hint}>{selected.from} ~ {selected.to} · 작성자 {selected.author} · {dateText(selected.createdAt)}</p>
                <p>자산 {selected.assets.length}건 · 접수 {selected.tickets.length}건 (완료 {selected.tickets.filter((item) => item.status === "완료").length}건) · 알림 {selected.notifications.length}건</p>
                <p className={styles.hint}>보고서 생성 시점의 기록입니다. {assetContext ? "선택한 자산의 내역만 표시하고 내려받습니다. 기존 전체 보고서 원본은 유지됩니다." : "자산은 생성 시점 전체 현황이며, 접수·알림은 조회 기간 내 등록 건입니다."}</p>
                <div className={styles.actions}><button type="button" onClick={() => download(reportCsv(selected), `운영보고서-${selected.from}-${selected.to}.csv`, "text/csv;charset=utf-8")}>CSV 내려받기</button><button type="button" onClick={() => download(JSON.stringify(selected, null, 2), `운영보고서-${selected.from}-${selected.to}.json`, "application/json")}>이력 포함 JSON</button></div>
                <h3>접수 내역</h3>{selected.tickets.length ? selected.tickets.map((item) => <p key={item.id}>{item.title} · {item.assetName || item.locationName} · {item.status}</p>) : <p>해당 기간 접수가 없습니다.</p>}
                <h3>알림 내역</h3>{selected.notifications.map((item) => <p key={item.id}>{item.title} · {item.status}</p>)}
              </> : <form className={styles.form} onChange={() => markDirty(true)} onSubmit={(event) => { event.preventDefault(); const fields = Object.fromEntries(new FormData(event.currentTarget)); persist((current) => ({ ...current, reports: [...current.reports, createOperationsReport(current, assets, { ...fields, author: actor, assetId: assetContext?.id })] }), "보고서를 생성했습니다. 목록에서 확인하거나 내려받으세요."); }}>
                <p className={styles.hint}>보고 대상: {assetContext?.name || "프로젝트 전체 자산"}</p><Field label="보고서 제목 *" name="title" required maxLength={160} placeholder="월간 설비 운영 보고서" /><Field label="조회 시작일 *" name="from" type="date" required /><Field label="조회 종료일 *" name="to" type="date" required /><p className={styles.hint}>등록·수신일 기준으로 집계하며 생성한 보고서는 이후 상태 변경에도 유지됩니다.</p><button className={styles.primary} type="submit">보고서 생성 및 저장</button>
              </form>)}
              <History items={selected.history} />
            </>}
          </section>
        </div>
      </>}
      {active === "profile" && <section className={styles.settings}><h2>내 운영자 정보</h2><p className={styles.hint}>{operations.mode === "SERVER" ? "로그인한 사용자의 운영 연락처입니다. 처리 이력의 작성자와 권한은 서버가 인증한 계정으로 기록합니다." : "이름은 로컬 처리 이력에 사용됩니다. 로그인 계정이나 권한을 변경하지 않습니다."}</p><form className={styles.form} onChange={() => markDirty(true)} onSubmit={(event) => { event.preventDefault(); const profile = Object.fromEntries([...new FormData(event.currentTarget)].map(([key, value]) => [key, value.trim()])); persist((current) => { if (!profile.name) throw new Error("표시 이름을 입력하세요."); return { ...current, profile }; }); }}>
        <Field label="표시 이름 *" name="name" defaultValue={data.profile.name || operatorName} required maxLength={80} /><Field label="부서" name="department" defaultValue={data.profile.department} maxLength={100} /><Field label="직무" name="role" defaultValue={data.profile.role} maxLength={100} /><Field label="연락처" name="phone" type="tel" defaultValue={data.profile.phone} maxLength={60} /><Field label="이메일" name="email" type="email" defaultValue={data.profile.email} maxLength={160} /><button className={styles.primary} type="submit">내 정보 저장</button>
      </form></section>}
      {active === "settings" && <SettingsWorkspace settings={settings} onSave={persist} onDirtyChange={markDirty} onBeforeNavigate={leave} />}
      </fieldset>
    </div>
  </Container>;
}
