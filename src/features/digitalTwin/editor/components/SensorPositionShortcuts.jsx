import { useState } from "react";
import styles from "./MonitoringSettingsPanel.module.css";
import layout from "./SensorPositionShortcuts.module.css";

const presets = [["0", 0], ["1/4", 1 / 4], ["1/3", 1 / 3], ["중앙", 1 / 2], ["2/3", 2 / 3], ["3/4", 3 / 4], ["1", 1]];
const axes = {
  x: ["가로", "왼쪽에서", "왼쪽 끝", "오른쪽 끝"],
  y: ["세로", "아래에서", "맨 아래", "맨 위"],
  z: ["깊이", "안쪽으로", "앞쪽 끝", "안쪽 끝"],
};
const cm = (metres) => Number((metres * 100).toFixed(2));

export default function SensorPositionShortcuts({ area, onChange }) {
  const [numerator, setNumerator] = useState("1");
  const [denominator, setDenominator] = useState("5");
  const n = Number(numerator), d = Number(denominator);
  const valid = numerator !== "" && Number.isSafeInteger(n) && Number.isSafeInteger(d) && d > 0 && n >= 0 && n <= d;
  const keys = Object.keys(area.lengths);
  const hasDepth = keys.includes("z");
  const atRatio = (key, ratio) => Math.abs(area.distances[key] - area.lengths[key] * ratio) < 1e-8;
  function place(ratios) {
    if (Object.entries(ratios).every(([key, ratio]) => atRatio(key, ratio))) return;
    const changes = area.move(ratios);
    if (changes) onChange(changes);
  }
  return <div className={layout.shortcuts} role="group" aria-label="센서 빠른 배치">
    <div className={layout.heading}><strong>빠른 배치</strong><span>{area.label}</span></div>
    <div className={layout.actions}>
      <button type="button" onClick={() => place({ x: .5, y: .5 })}>{hasDepth ? "가로·세로 중앙" : "면 정중앙"}</button>
      {hasDepth && <button type="button" onClick={() => place({ x: .5, y: .5, z: .5 })}>공간 정중앙</button>}
    </div>
    {keys.map((key) => {
      const [label, origin, start, end] = axes[key];
      const length = area.lengths[key], current = area.distances[key];
      return <div key={key} role="group" aria-label={`${label} 위치 · ${origin}`}>
        <div className={layout.axis}><span>{label} · {origin}</span><span>{cm(current)} / {cm(length)} cm</span></div>
        <div className={layout.presets}>
          {presets.map(([text, ratio]) => <button key={text} type="button"
            title={`${label} ${ratio === 0 ? start : ratio === 1 ? end : text} · ${cm(length * ratio)} cm`}
            aria-pressed={atRatio(key, ratio)}
            onClick={() => place({ [key]: ratio })}>{text}</button>)}
        </div>
      </div>;
    })}
    <details className={layout.custom}>
      <summary>비율 직접 입력</summary>
      <div className={layout.fraction}>
        <label className={styles.field}>분자<input type="number" inputMode="numeric" min="0" step="1" value={numerator} onChange={(event) => setNumerator(event.target.value)} /></label>
        <span aria-hidden="true">/</span>
        <label className={styles.field}>분모<input type="number" inputMode="numeric" min="1" step="1" value={denominator} onChange={(event) => setDenominator(event.target.value)} /></label>
        <output aria-label="입력한 비율">{valid ? `${Number((100 * n / d).toFixed(2))}%` : "—"}</output>
      </div>
      {!valid && <p role="alert" className={styles.help}>분모는 1 이상, 분자는 0부터 분모까지의 정수로 입력하세요.</p>}
      <div className={layout.actions}>{keys.map((key) =>
        <button type="button" key={key} disabled={!valid} onClick={() => place({ [key]: n / d })}>{axes[key][0]} 적용</button>
      )}</div>
    </details>
  </div>;
}
