import { useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ultrasoundLevel, ultrasoundUnit } from "../model/ultrasonicLevels.js";
import AudioPlayer from "./AudioPlayer.jsx";
import { monitoringApiBase } from "../api/monitoringClient.js";
import { roiAudioSelection } from "../model/roiMonitoring.js";
import { useListeningAudio } from "../store/useListeningAudio.js";
import { UltrasonicContext } from "../store/ultrasonicContext.js";
import { isFreshMeasurement } from "../model/monitoringContract.js";
import { ultrasonicSensorIdsAtPosition } from "../model/ultrasonicListeningTarget.js";
import { thermalColor } from "../model/thermalFrame.js";
import styles from "./GeneralObservationDashboard.module.css";
import { normalizeSensorProjection } from "../model/sensorImageTransform.js";

const MAX_FREQUENCY_HZ = 48000;

function spectrumBins(spectrum) {
  const bins = Array.isArray(spectrum) ? spectrum : spectrum?.bins;
  if (!Array.isArray(bins)) return [];
  return bins.slice(0, 4096).map((bin) => ({
    frequencyHz: Number((Array.isArray(bin) ? bin[0] : bin?.frequencyHz ?? bin?.frequency_hz) ?? NaN),
    levelDb: Number((Array.isArray(bin) ? bin[1] : bin?.levelDb ?? bin?.level_db) ?? NaN),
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

function spectrumSeries(input, thresholds = [], shift = 0) {
  const bins = spectrumBins(input);
  if (!bins.length) return null;
  const points = bins.map(({ frequencyHz, levelDb }) => ({ x: frequencyHz / 1000, y: levelDb + shift }));
  const peak = points.reduce((a, b) => b.y > a.y ? b : a);
  const values = [...points.map(({ y }) => y), ...thresholds.filter(Number.isFinite)];
  const min = Math.floor(Math.min(...values) / 10) * 10;
  const max = Math.max(min + 10, Math.ceil(Math.max(...values) / 10) * 10);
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

export function UltrasonicSpectrum({ reading }) {
  const series = useMemo(() => spectrumSeries(reading?.spectrum, [], reading?.spectrumShift), [reading?.spectrum, reading?.spectrumShift]);
  if (!series) return null;
  return <div className={styles.ultrasound}>
    <SignalChart spectrum series={series} levelUnit={reading.spectrumUnit ?? reading.unit} />
  </div>;
}

function SignalChart({ series, playback = false, spectrum = false, thresholds = [], levelUnit = "dB" }) {
  const gradientId = useId().replaceAll(":", "");
  const [cursor, setCursor] = useState(null);
  const title = spectrum ? "FFT 그래프" : playback ? "청취 음원 파형" : "신호 파형";
  const heading = <strong>{title}</strong>;
  if (!series) return <div className={styles.signalChart} data-spectrum={spectrum}>
    <div className={styles.chartHeading}>{heading}</div>
    <p className={styles.empty}>{spectrum ? "FFT 그래프 데이터 수신 대기 · 0–48 kHz" : "파형 데이터 수신 대기"}</p>
  </div>;

  const { points, end, min, max, unit, path, peak } = series;
  const last = points.length - 1;
  const index = Math.min(cursor ?? (peak ? points.indexOf(peak) : 0), last);
  const point = points[index];
  const marker = cursor !== null ? point : peak ?? (last === 0 ? point : null);
  const time = unit === "ms";
  const range = spectrum ? `강도 (${levelUnit}) · 0–${end} kHz` : `정규화 진폭 · ${time ? end.toFixed(2) + " ms" : "구간 (%)"}`;
  const readout = spectrum ? `${point.x.toFixed(2)} kHz · ${point.y.toFixed(1)} ${levelUnit}`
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
      ? `초음파 FFT 그래프, 0부터 ${end} kHz, 최대 신호 ${peak.x.toFixed(1)} kHz, ${peak.y.toFixed(1)} ${levelUnit}`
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
          {spectrum && thresholds.map((rule, thresholdIndex) => <line key={thresholdIndex} className={styles.chartThreshold}
            data-severity={rule.severity} x1="0" x2="100"
            y1={100 * (max - rule.threshold) / (max - min)} y2={100 * (max - rule.threshold) / (max - min)} />)}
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
function thresholdDifference(value, rule) {
  if (!Number.isFinite(value)) return "수신 대기";
  const difference = value - rule.threshold;
  return `${difference < 0 ? "−" : "+"}${Math.abs(difference).toFixed(1)}`;
}
function ThresholdList({ rules, valueFor, nameFor, ariaLabel = "설정한 판정 기준과 현재값 비교" }) {
  if (!rules.length) return null;
  return <ul className={styles.thresholdList} aria-label={ariaLabel}>
    {rules.map((rule, index) => { const value = valueFor(rule); return <li key={index} data-severity={rule.severity} data-triggered={ruleTriggered(value, rule)}>
      <span>{nameFor(rule)} {RULE_SYMBOLS[rule.operator]} {rule.threshold.toFixed(1)}</span>
      <strong>{thresholdDifference(value, rule)}</strong>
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

function ReadingHold({ name, row }) {
  if (row?.resultStatus !== "HELD") return null;
  return <small role="status" className={styles.hold} title={[row.reason, row.geometryStatus].filter(Boolean).join(" · ")}>
    {name} · {row.serverHoldMessage ?? "서버 판독 보류"}{row.localEstimate && " · 뷰어 계산값 표시 중"}
  </small>;
}

export default function GeneralObservationDashboard({ roi, point, rows, sensors = [], equipment, projectId, model, demo = false, overview = false, compact = false }) {
  const item = point?.measurements.find((entry) => entry.metric === "GENERAL");
  const configuredRules = item?.rules?.filter((rule) => Number.isFinite(rule.threshold) && RULE_SYMBOLS[rule.operator]) ?? [];
  const temperatureRules = configuredRules.filter((rule) => rule.metric === "TEMPERATURE" && TEMPERATURE_NAMES[rule.statistic]);
  const live = useContext(UltrasonicContext);
  const thermalSectionRef = useRef(null), thermalReadoutRef = useRef(null), audioRowRef = useRef(null);
  const audioSensorIds = useMemo(() => ultrasonicSensorIdsAtPosition(sensors, equipment, roi?.equipmentId, roi?.surface?.center),
    [sensors, equipment, roi]);
  const roiReading = rows.find((entry) => entry.metric === "ultrasound.db");
  const selection = useMemo(() => !overview && !demo && roi?.surface ? roiAudioSelection(roi, equipment) : null,
    [overview, demo, roi, equipment]);
  const { audio, error, playerProps } = useListeningAudio({
    enabled: !overview && (demo ? roiReading?.value != null : Boolean(monitoringApiBase && selection)),
    demo, projectId: live?.snapshot?.projectId || projectId, equipmentId: roi?.equipmentId, selection, model, sensorIds: audioSensorIds,
  });
  // A sensor spectrum is a reference, never an input to the ROI's alarm rules.
  const source = !demo && !overview && audioSensorIds.length === 1
    && live?.snapshot?.audioSources?.find((entry) => !entry.synthetic && entry.equipmentId === roi?.equipmentId
      && String(entry.sensorId) === audioSensorIds[0]);
  const reference = !roiReading?.calibrationRequired && !roiReading?.spectrum && !Number.isFinite(roiReading?.value)
    && source?.readings?.find((entry) => !entry.roiId && !entry.pointId && entry.quality === "GOOD"
      && (entry.spectrum?.bins ?? entry.spectrum)?.length);
  const ultrasound = reference ? { ...reference, ...ultrasoundLevel(reference, ultrasoundUnit(item), sensors) } : roiReading;
  const limits = configuredRules.filter((rule) => rule.metric === "ultrasound.db");
  const ultrasoundRules = reference || ultrasound?.calibrationRequired ? [] : limits;
  const graphRules = ultrasound?.spectrumUnit && ultrasound.spectrumUnit !== ultrasoundUnit(item) ? [] : ultrasoundRules;
  const temperatures = Object.fromEntries(rows.filter((entry) => entry.metric === "TEMPERATURE")
    .map((entry) => [entry.id.split(":").at(-1), entry]));
  const minimum = temperatures.min?.value, average = temperatures.average?.value, maximum = temperatures.max?.value;
  const hasTemperature = [minimum, maximum].every(Number.isFinite);
  const hasAverageOnly = !hasTemperature && Number.isFinite(average);
  const averageMarker = hasTemperature && Number.isFinite(average) && maximum > minimum
    ? Math.max(0, Math.min(100, (maximum - average) / (maximum - minimum) * 100)) : 50;
  const averageNearEnd = averageMarker < 18 || averageMarker > 82;
  const thermalSensorId = point?.thermalBinding?.sensorId ?? item?.sensorId;
  const thermalSensor = sensors.find((sensor) => sensor.id === thermalSensorId);
  const projection = thermalSensor ? normalizeSensorProjection(thermalSensor.textureProjection) : null;
  const reportedScale = temperatures.average?.temperatureScale ?? temperatures.max?.temperatureScale;
  const configuredScale = projection && { min: projection.temperatureMin, max: projection.temperatureMax, palette: projection.palette };
  const scaleRange = [reportedScale, configuredScale].find((scale) => Number.isFinite(scale?.min)
    && Number.isFinite(scale?.max) && scale.max > scale.min);
  const temperatureScale = { min: scaleRange?.min ?? minimum, max: scaleRange?.max ?? maximum,
    palette: reportedScale?.palette ?? projection?.palette ?? "JET" };
  const thermalGradient = temperatureGradient(minimum, maximum, temperatureScale);
  const spectrum = spectrumSeries(ultrasound?.spectrum, graphRules.map((rule) => rule.threshold), ultrasound?.spectrumShift);
  const peak = spectrum?.peak;
  const waveform = waveformSeries(ultrasound?.waveform, peak ? peak.x * 1000 : undefined);
  const playbackWave = !waveform && audio?.waveform ? waveformSeries(audio.waveform) : null;
  const signalValue = ultrasound?.value;
  const levelUnit = ultrasound?.unit ?? "dB";
  const spectrumUnit = ultrasound?.spectrumUnit ?? levelUnit;
  const temperatureValueFor = (rule) => ({ max: maximum, average, min: minimum })[rule.statistic];
  const latestMeasurement = [ultrasound?.measuredAt, temperatures.min?.measuredAt, temperatures.average?.measuredAt, temperatures.max?.measuredAt]
    .reduce((latest, value) => Number.isFinite(Date.parse(value)) && (!latest || Date.parse(value) > Date.parse(latest)) ? value : latest, null);
  useLayoutEffect(() => {
    if (!compact || !thermalReadoutRef.current || !audioRowRef.current) return undefined;
    const section = thermalSectionRef.current;
    const readout = thermalReadoutRef.current;
    const audioRow = audioRowRef.current;
    const ultrasoundSection = audioRow.closest(`.${styles.ultrasound}`);
    const measure = () => {
      const readoutTop = readout.getBoundingClientRect().top;
      const audioTop = audioRow.getBoundingClientRect().top;
      if (audioTop <= readoutTop) {
        readout.style.height = "";
        return;
      }
      const legend = section?.querySelector(`.${styles.thresholdList}`);
      const legendHeight = legend?.getBoundingClientRect().height ?? 0;
      const gap = legend ? Number.parseFloat(getComputedStyle(section).rowGap) || 0 : 0;
      readout.style.height = `${Math.max(0, audioTop - readoutTop - legendHeight - gap)}px`;
    };
    const observer = new ResizeObserver(measure);
    [ultrasoundSection, section].filter(Boolean).forEach((element) => observer.observe(element));
    measure();
    return () => {
      observer.disconnect();
      readout.style.height = "";
    };
  }, [compact, hasTemperature, temperatureRules.length, hasAverageOnly, overview, demo]);
  const thermalSection = <section ref={thermalSectionRef} className={styles.section} aria-label="관심 영역 열화상">
      <div className={styles.heading}><strong>{overview ? "온도 분포" : "온도"}</strong></div>
      {hasTemperature ? <div ref={thermalReadoutRef} className={styles.thermalReadout} data-average-near-end={averageNearEnd} data-has-thresholds={temperatureRules.length > 0}>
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
        <strong>{formatTemperature(average)}<small> °C</small></strong><span>온도 · 최고·최저 정보 없음</span>
      </div> : <p className={styles.empty}>{temperatures.max?.resultStatus === "HELD" ? "판독 보류" : "이 영역의 온도 데이터 수신 대기"}</p>}
      <ThresholdList rules={temperatureRules} valueFor={temperatureValueFor}
        nameFor={(rule) => TEMPERATURE_NAMES[rule.statistic]} ariaLabel="온도 임계치와 현재 온도 비교" />
    </section>;
  return <div className={styles.dashboard} data-compact={compact}>
    <ReadingHold name="열화상" row={temperatures.max} />
    <ReadingHold name="초음파" row={roiReading} />
    {latestMeasurement && <RelativeUpdatedAt value={latestMeasurement} />}
    {!compact && thermalSection}
    <section className={`${styles.section} ${styles.ultrasound}`} aria-label="관심 영역 검출 데시벨">
      <dl className={styles.readouts}>
        <div className={styles.signalValue}>
          <dt>검출 데시벨</dt>
          <dd data-empty={signalValue == null}>{signalValue == null ? ultrasound?.calibrationRequired ? "환산 기준 필요" : ultrasound?.state?.label ?? "수신 대기" : <>{Number(signalValue).toFixed(1)} <small>{levelUnit}</small></>}</dd>
        </div>
        {peak && <div className={styles.peakValue}><dt>피크</dt><dd>{peak.x.toFixed(1)}<small>kHz</small>{" "}{Math.round(peak.y)}<small>{spectrumUnit}</small></dd></div>}
      </dl>
      {roiReading?.calibrationRequired && limits.length > 0 && <small className={styles.hold} role="status">초음파 판정 보류 · {ultrasoundUnit(item)} 환산 기준 필요</small>}
      {reference && <small className={styles.sourceNames}>
        {source.name || `센서 ${source.sensorId}`} · {live.status === "CONNECTED" && isFreshMeasurement(reference, live.now) ? "센서 측정" : "이전 센서 측정"} · {new Date(reference.measuredAt).toLocaleTimeString("ko-KR")}
      </small>}
      {ultrasound?.sourceNames?.length > 0 && <small className={styles.sourceNames}>{ultrasound.sourceNames.join(", ")}</small>}
      <SignalChart spectrum series={spectrum} thresholds={graphRules} levelUnit={spectrumUnit} />
      <ThresholdList rules={ultrasoundRules} valueFor={() => signalValue} nameFor={(rule) => rule.severity === "DANGER" ? "이상" : "요주의"} />
      <SignalChart series={waveform || playbackWave} playback={Boolean(playbackWave)} />
      {!overview && <div ref={audioRowRef} className={styles.audioRow}>
        <AudioPlayer {...playerProps} src={audio?.url} ariaLabel="관심 영역 관측 소리" />
      </div>}
      {!overview && !demo && !monitoringApiBase && <small className={styles.sourceNames}>관측 서버 연결 후 소리를 들을 수 있습니다.</small>}
      {error && <p role="alert" className={styles.error}>{error}</p>}
    </section>
    {compact && thermalSection}
  </div>;
}
