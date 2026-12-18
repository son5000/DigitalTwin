import { useEffect, useRef, useState } from "react";
import { textureAssetRepository } from "../api/textureAssetRepository.js";
import { storeTextureImage } from "../api/storeTextureImage.js";
import { equipmentTextureFaces, setFaceTexture } from "../model/equipmentFaceTextures.js";
import { fetchVisionSamples, TEXTURE_SAMPLES, visionSampleLabel } from "../model/visionSamples.js";
import styles from "./MonitoringSettingsPanel.module.css";

function TexturePreview({ assetId }) {
  const [preview, setPreview] = useState(null);
  useEffect(() => {
    let active = true, url;
    textureAssetRepository.get(assetId).then((asset) => {
      if (!active) return;
      if (!asset?.blob) throw new Error();
      url = URL.createObjectURL(asset.blob);
      setPreview({ name: asset.name, width: asset.width, height: asset.height, url });
    }).catch(() => { if (active) setPreview({ error: true }); });
    return () => { active = false; if (url) URL.revokeObjectURL(url); };
  }, [assetId]);
  if (!preview) return <span role="status">이미지 확인 중…</span>;
  if (preview.error) return <span role="alert">이미지를 불러올 수 없습니다. 다시 선택해 주세요.</span>;
  return <div className={styles.facePreview}>
    <img src={preview.url} alt="현재 면에 적용한 텍스처" />
    <div>{visionSampleLabel(preview.name) || preview.name}{preview.width && <small>{preview.width} × {preview.height} px</small>}</div>
  </div>;
}

function FaceImagePicker({ equipment, face, onUpdateEquipment, onPendingChange }) {
  const input = useRef(null);
  const controller = useRef(null);
  const [samples, setSamples] = useState(null);
  const [sampleUrl, setSampleUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const assetId = equipment.metadata?.faceTextures?.[face]?.textureAssetId;
  const sample = samples?.find((item) => item.url === sampleUrl) ?? samples?.[0];
  useEffect(() => {
    const request = new AbortController();
    controller.current = request;
    fetchVisionSamples(request.signal, TEXTURE_SAMPLES).then((items) => {
      if (!request.signal.aborted) setSamples(items);
    }).catch(() => { if (!request.signal.aborted) setSamples([]); });
    return () => request.abort();
  }, [revision]);

  async function apply(file) {
    if (busy) return;
    const { signal } = controller.current;
    setError(""); setBusy(true); onPendingChange?.(1);
    try {
      if (!file) {
        const response = await fetch(sample.url, { signal, cache: "no-store" });
        if (!response.ok) throw new Error("샘플 이미지를 불러올 수 없습니다.");
        const blob = await response.blob();
        file = new File([blob], sample.name, { type: blob.type });
      }
      const asset = await storeTextureImage(file);
      if (signal.aborted) { await textureAssetRepository.remove(asset.id); return; }
      onUpdateEquipment(setFaceTexture(equipment, face, asset.id));
    } catch (issue) {
      if (!signal.aborted) setError(issue.message || "이미지를 적용하지 못했습니다.");
    } finally {
      if (!signal.aborted) setBusy(false);
      onPendingChange?.(-1);
    }
  }

  return <>
    {assetId && <TexturePreview key={assetId} assetId={assetId} />}
    <div className={styles.actionRow}>
      <input hidden type="file" ref={input} accept="image/png,image/jpeg,image/webp" onChange={(event) => {
        const file = event.target.files?.[0]; event.target.value = "";
        if (file) void apply(file);
      }} />
      <button type="button" disabled={busy} onClick={() => input.current?.click()}>이미지 업로드</button>
      {assetId && <button type="button" disabled={busy} onClick={() => {
        setError(""); onUpdateEquipment(setFaceTexture(equipment, face, null));
      }}>텍스처 해제</button>}
    </div>
    <div className={styles.faceSample}>
      <label className={styles.field}><span>텍스처 샘플</span>
        <select value={sample?.url ?? ""} disabled={busy || !sample} onChange={(event) => setSampleUrl(event.target.value)}>
          {!sample && <option value="">{samples ? "사용 가능한 샘플 없음" : "불러오는 중…"}</option>}
          {samples?.map((item) => <option key={item.url} value={item.url}>{item.label}</option>)}
        </select>
      </label>
      {sample ? <button type="button" disabled={busy} onClick={() => apply()}>샘플 적용</button>
        : <button type="button" disabled={busy || !samples} onClick={() => { setSamples(null); setRevision((n) => n + 1); }}>다시 불러오기</button>}
    </div>
    {busy && <p className={styles.help} role="status">이미지 적용 중…</p>}
    {error && <p role="alert" className={styles.help}>{error}</p>}
  </>;
}

export default function EquipmentFaceTextures({ equipment, onUpdateEquipment, onPendingChange }) {
  const [choice, setChoice] = useState("");
  const faces = equipmentTextureFaces(equipment);
  const bindings = equipment.metadata?.faceTextures ?? {};
  const appliedFaces = faces.filter(({ id }) => bindings[id]?.textureAssetId);
  const face = faces.find(({ id }) => id === choice)
    ?? appliedFaces[0]
    ?? faces.find(({ id }) => ["FRONT", "front-doors-outside", "front-outside"].includes(id))
    ?? faces[0];
  const inactive = Object.keys(bindings).filter((id) => !faces.some((item) => item.id === id));
  if (!face && !inactive.length) return null;
  return <fieldset className={styles.faceTextures}>
    <legend>외관 텍스처</legend>
    <p className={styles.help}>선택한 면에 이미지를 입힙니다. 실시간 영상은 이미지 위에 표시됩니다.</p>
    {face && <>
      <div className={styles.field}>
        <span role="status">적용된 면 {appliedFaces.length ? `${appliedFaces.length}개` : "없음"}</span>
        {appliedFaces.length > 0 && <div className={styles.compactMetrics} role="group" aria-label="텍스처가 적용된 면">
          {appliedFaces.map(({ id, label }) => <button key={id} type="button"
            aria-pressed={face.id === id} onClick={() => setChoice(id)}>{label}</button>)}
        </div>}
      </div>
      <label className={styles.field}><span>적용할 면</span>
        <select value={face.id} onChange={(event) => setChoice(event.target.value)}>
          {faces.map(({ id, label }) => <option key={id} value={id}>{label}{bindings[id]?.textureAssetId ? " · 적용됨" : ""}</option>)}
        </select>
      </label>
      <FaceImagePicker key={face.id} face={face.id} equipment={equipment} onUpdateEquipment={onUpdateEquipment} onPendingChange={onPendingChange} />
    </>}
    {!!inactive.length && <button type="button" onClick={() => onUpdateEquipment({ metadata: {
      faceTextures: Object.fromEntries(Object.entries(bindings).filter(([id]) => !inactive.includes(id))),
    } })}>현재 도형에 없는 면의 이미지 해제 ({inactive.length})</button>}
  </fieldset>;
}
