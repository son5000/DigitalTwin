import { useEffect, useId, useRef, useState } from "react";
import UltrasonicPlayer from "./UltrasonicPlayer.jsx";
import { backendFeMode, monitoringApiBase, requestPointAudio } from "../api/monitoringClient.js";
import { roiAudioSelection } from "../model/roiMonitoring.js";
import { DEFAULT_FREQUENCY_BANDS } from "../model/observationProfiles.js";
import { demoAudioBlob } from "../model/monitoringDemo.js";
import { thermalColor } from "../model/thermalFrame.js";
import styles from "./GeneralObservationDashboard.module.css";

const MAX_FREQUENCY_HZ = 48000;

function spectrumBins(spectrum) {
  const bins = Array.isArray(spectrum) ? spectrum : spectrum?.bins;
  if (!Array.isArray(bins)) return [];
  return bins.slice(0, 4096).map((bin) => ({
    frequencyHz: Number(Array.isArray(bin) ? bin[0] : bin.frequencyHz),
    levelDb: Number(Array.isArray(bin) ? bin[1] : bin.levelDb),
  })).filter((bin) => Number.isFinite(bin.frequencyHz) && bin.frequencyHz >= 0
    && bin.frequencyHz <= MAX_FREQUENCY_HZ && Number.isFinite(bin.levelDb))
    .sort((a, b) => a.frequencyHz - b.frequencyHz);
}

function waveformData(waveform, peakHz) {
  const raw = Array.isArray(waveform) ? waveform : waveform?.samples;
  if (!Array.isArray(raw) || !raw.length) return null;
  const sampleRateHz = Number(waveform?.sampleRateHz);
  const periodSamples = sampleRateHz > 0 && peakHz > 0 ? sampleRateHz / peakHz : 24;
  const windowSize = Math.min(raw.length, Math.max(64, Math.min(512, Math.round(periodSamples * 14))));
  const samples = raw.slice(0, windowSize).map(Number).filter(Number.isFinite);
  if (!samples.length) return null;
  const amplitude = Math.max(...samples.map(Math.abs));
  const scale = amplitude > 1 ? amplitude <= 32768 ? 32768 : amplitude : 1;
  return { samples: samples.map((value) => Math.max(-1, Math.min(1, value / scale))),
    durationMs: sampleRateHz > 0 ? samples.length / sampleRateHz * 1000 : null };
}

function makeSeries(points, end, min, max, unit, peak = null) {
  if (!points.length) return null;
  // Keep every measured bin, including narrow peaks between adjacent display pixels.
  const path = points.map(({ x, y }, i) =>
    `${i ? "L" : "M"}${(100 * x / end).toFixed(3)} ${(100 * (max - y) / (max - min)).toFixed(3)}`).join("");
  return { points, end, min, max, unit, peak, path };
}

function spectrumSeries(input) {
  const bins = spectrumBins(input);
  if (!bins.length) return null;
  const points = bins.map(({ frequencyHz, levelDb }) => ({ x: frequencyHz / 1000, y: levelDb }));
  const peak = points.reduce((a, b) => b.y > a.y ? b : a);
  const min = Math.floor(Math.min(...points.map(({ y }) => y)) / 10) * 10;
  const max = Math.max(min + 10, Math.ceil(peak.y / 10) * 10);
  return makeSeries(points, MAX_FREQUENCY_HZ / 1000, min, max, "kHz", peak);
}

function waveformSeries(input, peakHz) {
  const wave = waveformData(input, peakHz);
  if (!wave) return null;
  const end = wave.durationMs || 100;
  const points = wave.samples.map((y, i) => ({ x: i * end / Math.max(1, wave.samples.length - 1), y }));
  return makeSeries(points, end, -1, 1, wave.durationMs ? "ms" : "%");
}

function nearestSample(points, x) {
  let low = 0, high = points.length - 1;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (points[mid].x < x) low = mid + 1;
    else high = mid;
  }
  return low && x - points[low - 1].x < points[low].x - x ? low - 1 : low;
}

function SignalChart({ series, spectrum = false }) {
  const gradientId = useId().replaceAll(":", "");
  const [cursor, setCursor] = useState(null);
  const title = spectrum ? "FFT 스펙트럼" : "신호 파형";
  const heading = <strong>{title}</strong>;
  if (!series) return <div className={styles.signalChart} data-spectrum={spectrum}>
    <div className={styles.chartHeading}>{heading}</div>
    <p className={styles.empty}>{spectrum ? "FFT 데이터 수신 대기 · 0–48 kHz" : "파형 데이터 수신 대기"}</p>
  </div>;

  const { points, end, min, max, unit, path, peak } = series;
  const last = points.length - 1;
  const index = Math.min(cursor ?? (peak ? points.indexOf(peak) : 0), last);
  const point = points[index];
  const marker = cursor !== null ? point : peak ?? (last === 0 ? point : null);
  const time = unit === "ms";
  const range = spectrum ? `강도 (dB) · 0–${end} kHz` : `정규화 진폭 · ${time ? end.toFixed(2) + " ms" : "구간 (%)"}`;
  const readout = spectrum ? `${point.x.toFixed(2)} kHz · ${point.y.toFixed(1)} dB`
    : `${point.x.toFixed(time ? 3 : 1)} ${unit} · ${point.y.toFixed(3)}`;
  const startX = 100 * points[0].x / end, endX = 100 * points[last].x / end;

  function inspect(event) {
    const rect = event.currentTarget.getBoundingClientRect();
    setCursor(nearestSample(points, (event.clientX - rect.left) / rect.width * end));
  }
  function step(event) {
    const next = { ArrowLeft: index - 1, ArrowDown: index - 1, ArrowRight: index + 1, ArrowUp: index + 1, Home: 0, End: last }[event.key];
    if (!Number.isInteger(next)) return;
    event.preventDefault();
    event.stopPropagation();
    setCursor(Math.min(last, Math.max(0, next)));
  }

  return <div className={styles.signalChart} data-spectrum={spectrum}>
    <div className={styles.chartHeading}>{heading}<span data-inspecting={cursor !== null}>{cursor === null ? range : readout}</span></div>
    <div className={styles.chart} role="group" aria-label={peak
      ? `초음파 FFT 스펙트럼, 0부터 ${end} kHz, 최대 신호 ${peak.x.toFixed(1)} kHz, ${peak.y.toFixed(1)} dB`
      : `초음파 신호 파형, ${range}`}>
      <div className={styles.yAxis} aria-hidden="true">
        {(spectrum ? [max, (max + min) / 2, min] : ["+1", "0", "−1"]).map((tick) => <span key={tick}>{tick}</span>)}
      </div>
      <div className={styles.plot} role="slider" tabIndex={0} aria-label={`${title} 측정 지점`}
        aria-valuemin={0} aria-valuemax={last} aria-valuenow={index} aria-valuetext={readout}
        onPointerDown={inspect} onPointerMove={inspect} onPointerLeave={() => setCursor(null)}
        onFocus={() => setCursor((value) => value ?? index)} onBlur={() => setCursor(null)} onKeyDown={step}>
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          <path className={styles.grid} d="M0 0H100 M0 50H100 M25 0V100 M50 0V100 M75 0V100" />
          <path className={styles.axis} d={spectrum ? "M0 100H100" : "M0 50H100"} />
          {spectrum && <>
            <defs><linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
              <stop stopColor="var(--signal-line)" stopOpacity=".32" />
              <stop offset="1" stopColor="var(--signal-line)" stopOpacity=".025" />
            </linearGradient></defs>
            <path d={`${path}L${endX} 100H${startX}Z`} fill={`url(#${gradientId})`} />
          </>}
          <path d={path} className={styles.trace} />
        </svg>
        {marker && <span aria-hidden="true" className={styles.marker} style={{
          left: `${100 * marker.x / end}%`, "--signal-y": `${100 * (max - marker.y) / (max - min)}%`,
        }} />}
      </div>
      <div className={styles.xAxis} aria-hidden="true">
        {[0, .25, .5, .75, 1].map((part) => <span key={part} style={{ left: `${part * 100}%` }}>{(part * end).toFixed(time ? 2 : 0)}</span>)}
      </div>
    </div>
  </div>;
}

function formatTemperature(value) {
  return Number.isFinite(value) ? value.toFixed(1) : "—";
}

const RULE_SYMBOLS = { gt: ">", gte: "≥", lt: "<", lte: "≤" };
const TEMPERATURE_NAMES = { max: "최고", average: "평균", min: "최저" };
function ruleTriggered(value, rule) {
  if (!Number.isFinite(value)) return false;
  return rule.operator === "gt" ? value > rule.threshold : rule.operator === "gte" ? value >= rule.threshold
    : rule.operator === "lt" ? value < rule.threshold : value <= rule.threshold;
}
function thresholdOffset(value, rule, unit) {
  if (!Number.isFinite(value)) return "수신 대기";
  const difference = value - rule.threshold;
  const state = ruleTriggered(value, rule) ? rule.severity === "DANGER" ? "이상" : "요주의" : "정상";
  return `${difference < 0 ? "−" : "+"}${Math.abs(difference).toFixed(1)} ${unit} · ${state}`;
}
function ThresholdList({ rules, valueFor, nameFor, unit }) {
  if (!rules.length) return null;
  return <ul className={styles.thresholdList} aria-label="설정한 판정 기준과 현재값 비교">
    {rules.map((rule, index) => { const value = valueFor(rule); return <li key={index} data-severity={rule.severity} data-triggered={ruleTriggered(value, rule)}>
      <span>{nameFor(rule)} {RULE_SYMBOLS[rule.operator]} {rule.threshold.toFixed(1)} {unit}</span>
      <strong>{thresholdOffset(value, rule, unit)}</strong>
    </li>; })}
  </ul>;
}

function temperatureGradient(min, max, scale) {
  if (![min, max, scale?.min, scale?.max].every(Number.isFinite) || scale.max < scale.min) return null;
  const span = scale.max - scale.min;
  const stops = Array.from({ length: 9 }, (_, index) => {
    const temperature = max - (max - min) * index / 8;
    const color = thermalColor(span ? (temperature - scale.min) / span : .5, scale.palette);
    return `rgb(${color.join(" ")}) ${index * 12.5}%`;
  });
  return `linear-gradient(to bottom, ${stops.join(", ")})`;
}

function RelativeUpdatedAt({ value }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const seconds = Math.max(0, Math.floor((now - Date.parse(value)) / 1000));
  const elapsed = seconds < 1 ? "방금 전" : seconds < 60 ? `${seconds}초 전`
    : seconds < 3600 ? `${Math.floor(seconds / 60)}분 전`
      : seconds < 86400 ? `${Math.floor(seconds / 3600)}시간 전` : `${Math.floor(seconds / 86400)}일 전`;
  return <time className={styles.lastUpdated} dateTime={value} title={new Date(value).toLocaleString("ko-KR", { hour12: false })}>갱신 {elapsed}</time>;
}

export default function GeneralObservationDashboard({ roi, point, rows, equipment, projectId, model, demo = false, overview = false, compact = false }) {
  const item = point?.measurements.find((entry) => entry.metric === "GENERAL");
  const configuredRules = item?.rules?.filter((rule) => Number.isFinite(rule.threshold) && RULE_SYMBOLS[rule.operator]) ?? [];
  const temperatureRules = configuredRules.filter((rule) => rule.metric === "TEMPERATURE" && TEMPERATURE_NAMES[rule.statistic]);
  const ultrasoundRules = configuredRules.filter((rule) => rule.metric === "ultrasound.db");
  const bands = item?.analysisConfig?.bands ?? DEFAULT_FREQUENCY_BANDS;
  const [bandId, setBandId] = useState("");
  const [listening, setListening] = useState(false);
  const [audio, setAudio] = useState(null);
  const [error, setError] = useState("");
  const audioRef = useRef(null), queuedAudio = useRef(null);
  const band = bands.find((entry) => entry.id === bandId);
  const ultrasound = rows.find((entry) => entry.metric === "ultrasound.db");
  const temperatures = Object.fromEntries(rows.filter((entry) => entry.metric === "TEMPERATURE")
    .map((entry) => [entry.id.split(":").at(-1), entry]));
  const minimum = temperatures.min?.value, average = temperatures.average?.value, maximum = temperatures.max?.value;
  const hasTemperature = [minimum, maximum].every(Number.isFinite);
  const hasAverageOnly = !hasTemperature && Number.isFinite(average);
  const averageMarker = hasTemperature && Number.isFinite(average) && maximum > minimum
    ? Math.max(0, Math.min(100, (maximum - average) / (maximum - minimum) * 100)) : 50;
  const averageNearEnd = averageMarker < 18 || averageMarker > 82;
  const thermalGradient = temperatureGradient(minimum, maximum, temperatures.average?.temperatureScale ?? temperatures.max?.temperatureScale);
  const spectrum = spectrumSeries(ultrasound?.spectrum);
  const peak = spectrum?.peak;
  const waveform = waveformSeries(ultrasound?.waveform, peak ? peak.x * 1000 : undefined);
  const signalValue = ultrasound?.value;
  const temperatureValueFor = (rule) => ({ max: maximum, average, min: minimum })[rule.statistic];
  const ultrasoundScaleMin = Math.min(0, ...ultrasoundRules.map((rule) => rule.threshold), Number.isFinite(signalValue) ? signalValue : 0);
  const ultrasoundScaleMax = Math.max(100, ...ultrasoundRules.map((rule) => rule.threshold), Number.isFinite(signalValue) ? signalValue : 100);
  const ultrasoundPosition = (value) => `${(value - ultrasoundScaleMin) / Math.max(1, ultrasoundScaleMax - ultrasoundScaleMin) * 100}%`;
  const latestMeasurement = [ultrasound?.measuredAt, temperatures.min?.measuredAt, temperatures.average?.measuredAt, temperatures.max?.measuredAt]
    .reduce((latest, value) => Number.isFinite(Date.parse(value)) && (!latest || Date.parse(value) > Date.parse(latest)) ? value : latest, null);
  useEffect(() => {
    if (backendFeMode || !listening || overview || !monitoringApiBase || demo) return undefined;
    const controller = new AbortController();
    let active = true, timer;
    const request = async () => {
      try {
        const selection = roiAudioSelection(roi, equipment);
        const result = await requestPointAudio(projectId, roi.equipmentId, { ...selection, model,
          ...(band ? { frequencyRangeHz: [band.fromHz, band.toHz] } : {}) }, controller.signal);
        if (active) {
          if (!audioRef.current || audioRef.current.ended || audioRef.current.paused) setAudio(result);
          else queuedAudio.current = result;
          setError("");
        }
      } catch (issue) { if (active && !controller.signal.aborted) setError(issue.message); }
      finally { if (active) timer = setTimeout(request, 3000); }
    };
    void request();
    return () => { active = false; clearTimeout(timer); controller.abort(); queuedAudio.current = null; };
  }, [listening, band, roi, equipment, projectId, model, demo, overview]);
  useEffect(() => {
    if (!listening || overview || !demo || !signalValue) return undefined;
    const url = URL.createObjectURL(demoAudioBlob());
    let active = true;
    queueMicrotask(() => { if (active) setAudio({ url, measuredAt: new Date().toISOString() }); });
    return () => { active = false; URL.revokeObjectURL(url); };
  }, [listening, demo, bandId, signalValue, overview]);
  const thermalSection = <section className={styles.section} aria-label="관심 영역 열화상">
      <div className={styles.heading}><strong>{overview ? "온도 분포" : "영역 온도"}</strong></div>
      {hasTemperature ? <div className={styles.thermalReadout} data-average-near-end={averageNearEnd} data-has-thresholds={temperatureRules.length > 0}>
        <div className={styles.palette} aria-hidden="true"><span className={styles.paletteBar} style={{ background: thermalGradient ?? undefined }} />
          {temperatureRules.map((rule, index) => <span key={index} className={styles.temperatureThreshold} data-severity={rule.severity}
            style={{ top: `${maximum === minimum ? rule.threshold > maximum ? 2 : rule.threshold < minimum ? 98 : 50
              : Math.max(2, Math.min(98, (maximum - rule.threshold) / (maximum - minimum) * 100))}%` }} />)}
        </div>
        <dl className={styles.temperatureValues}>
          <div className={styles.temperatureMax}><dt>최고</dt><dd>{formatTemperature(maximum)}<small> °C</small></dd></div>
          <div className={styles.temperatureAverage} style={{ top: `${averageMarker}%` }}><dt>평균</dt><dd>{formatTemperature(average)}<small> °C</small></dd></div>
          <div className={styles.temperatureMin}><dt>최저</dt><dd>{formatTemperature(minimum)}<small> °C</small></dd></div>
        </dl>
      </div> : hasAverageOnly ? <div className={styles.singleTemperature}>
        <strong>{formatTemperature(average)}<small> °C</small></strong><span>영역 온도 · 최고·최저 정보 없음</span>
      </div> : <p className={styles.empty}>이 영역의 온도 데이터 수신 대기</p>}
      <ThresholdList rules={temperatureRules} valueFor={temperatureValueFor}
        nameFor={(rule) => `${TEMPERATURE_NAMES[rule.statistic]}${hasTemperature && (rule.threshold < minimum || rule.threshold > maximum) ? " (범위 밖)" : ""}`} unit="°C" />
    </section>;
  return <div className={styles.dashboard} data-compact={compact}>
    {latestMeasurement && <RelativeUpdatedAt value={latestMeasurement} />}
    {!compact && thermalSection}
    <section className={`${styles.section} ${styles.ultrasound}`} aria-label="관심 영역 초음파">
      <dl className={styles.readouts}>
        <div className={styles.signalValue}>
          <dt>{overview ? "초음파" : "영역 초음파"}</dt>
          <dd data-empty={signalValue == null}>{signalValue == null ? "수신 대기" : <>{Number(signalValue).toFixed(1)} <small>dB</small></>}</dd>
        </div>
        {peak && <>
          <div><dt>피크 주파수</dt><dd>{peak.x.toFixed(1)} <small>kHz</small></dd></div>
          <div><dt>피크 레벨</dt><dd>{peak.y.toFixed(1)} <small>dB</small></dd></div>
        </>}
      </dl>
      {ultrasound?.sourceNames?.length > 0 && <small className={styles.sourceNames}>{ultrasound.sourceNames.join(", ")}</small>}
      {ultrasoundRules.length > 0 && <div className={styles.ultrasoundThresholds} aria-label="초음파 현재값과 판정 기준">
        <div className={styles.thresholdTrack} aria-hidden="true">
          {ultrasoundRules.map((rule, index) => <span key={index} className={styles.thresholdMark} data-severity={rule.severity} style={{ left: ultrasoundPosition(rule.threshold) }} />)}
          {Number.isFinite(signalValue) && <span className={styles.thresholdCurrent} style={{ left: ultrasoundPosition(signalValue) }} />}
        </div>
        <div className={styles.thresholdScale}><span>{ultrasoundScaleMin.toFixed(0)} dB</span><span className={styles.thresholdKey}>현재 · ┃ 기준</span><span>{ultrasoundScaleMax.toFixed(0)} dB</span></div>
        <ThresholdList rules={ultrasoundRules} valueFor={() => signalValue} nameFor={(rule) => rule.severity === "DANGER" ? "이상" : "요주의"} unit="dB" />
      </div>}
      <SignalChart spectrum series={spectrum} />
      <SignalChart series={waveform} />
      {!overview && backendFeMode && !demo && <UltrasonicPlayer equipmentId={roi.equipmentId} />}
      {!overview && (!backendFeMode || demo) && <div className={styles.audioRow}>
        <label>청취 대역
          <select value={bandId} onChange={(event) => { setBandId(event.target.value); setAudio(null); }}>
            <option value="">전체 대역</option>{bands.map((entry) => <option value={entry.id} key={entry.id}>{entry.name} · {entry.fromHz.toLocaleString()}–{entry.toHz.toLocaleString()} Hz</option>)}
          </select>
        </label>
        <button type="button" disabled={!demo && !monitoringApiBase} aria-pressed={listening}
          onClick={() => { setListening((value) => !value); setAudio(null); queuedAudio.current = null; }}>
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" aria-hidden="true">
            {listening ? <rect x="5" y="5" width="14" height="14" rx="1" fill="currentColor" /> : <path d="M4 17v-5a8 8 0 0 1 16 0v5M4 14h4v7H6a2 2 0 0 1-2-2zM20 14h-4v7h2a2 2 0 0 0 2-2z" />}
          </svg>
          {listening ? "듣기 중지" : "소리 듣기"}
        </button>
      </div>}
      {!overview && !demo && !monitoringApiBase && <small className={styles.sourceNames}>관측 서버 연결 후 소리를 들을 수 있습니다.</small>}
      {!overview && listening && (!demo || signalValue != null) && audio?.url && <audio ref={audioRef} key={`${audio.url}:${audio.measuredAt ?? ""}`} controls autoPlay loop={demo} src={audio.url} aria-label={`${band?.name ?? "전체 대역"} 관측 소리`} onEnded={() => { setAudio(queuedAudio.current); queuedAudio.current = null; }} />}
      {error && <p role="alert" className={styles.error}>{error}</p>}
    </section>
    {compact && thermalSection}
  </div>;
}
