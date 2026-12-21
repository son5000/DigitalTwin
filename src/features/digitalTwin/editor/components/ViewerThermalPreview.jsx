import { useEffect, useRef } from "react";
import { temperaturePixels } from "../model/thermalFrame.js";
import styles from "./ViewerThermalPreview.module.css";

export default function ViewerThermalPreview({ grid, summary, url, thermalError }) {
  const canvasRef = useRef(null);
  useEffect(() => {
    if (!grid || !summary || !canvasRef.current) return;
    const pixels = temperaturePixels(grid, summary.min, summary.max, "JET", false);
    if (!pixels) return;
    const canvas = canvasRef.current;
    canvas.width = grid.width; canvas.height = grid.height;
    canvas.getContext("2d")?.putImageData(new ImageData(new Uint8ClampedArray(pixels), grid.width, grid.height), 0, 0);
  }, [grid, summary]);
  if (url) return <div className={styles.preview}>
    <img src={url} crossOrigin="anonymous" alt="열화상 영상" />
    <small>{thermalError ? "온도 데이터를 불러오지 못해 영상만 표시합니다." : "영상만 수신 중 · 온도 데이터 없음"}</small>
  </div>;
  if (!grid || !summary) return null;
  return <div className={styles.preview}>
    <canvas ref={canvasRef} role="img" aria-label={`열화상 온도 분포, 최저 ${summary.min.toFixed(1)}도, 최고 ${summary.max.toFixed(1)}도`} />
    <div className={styles.scale} aria-label="온도 색상 범위"><span>{summary.min.toFixed(1)} ℃</span><i /><span>{summary.max.toFixed(1)} ℃</span></div>
  </div>;
}
