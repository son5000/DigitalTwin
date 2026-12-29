import { useEffect, useRef, useState } from "react";
import styles from "./AudioPlayer.module.css";

function formatTime(value) {
  if (!Number.isFinite(value) || value < 0) return "0:00";
  const seconds = Math.floor(value);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

export default function AudioPlayer({
  src,
  continuous = false,
  onPlay,
  onPauseRequest,
  onResumeRequest,
  loop = false,
  preload = "auto",
  ariaLabel = "오디오 재생",
  volume = 0.8,
  muted = false,
  onVolumeChange,
  onMutedChange,
  onEnded,
  onCanPlay,
  onError,
}) {
  const audioRef = useRef(null);
  const playing = continuous;
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [localVolume, setLocalVolume] = useState(volume);
  const [localMuted, setLocalMuted] = useState(muted);
  const [notice, setNotice] = useState("");
  const effectiveVolume = onVolumeChange ? volume : localVolume;
  const effectiveMuted = onMutedChange ? muted : localMuted;
  const available = Boolean(src);

  useEffect(() => {
    if (!notice) return undefined;
    const timer = window.setTimeout(() => setNotice(""), 2600);
    return () => window.clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    const player = audioRef?.current;
    if (!player) return;
    player.volume = Math.max(0, Math.min(1, Number(effectiveVolume) || 0));
    player.muted = Boolean(effectiveMuted);
  }, [audioRef, effectiveVolume, effectiveMuted]);

  const togglePlayback = () => {
    const player = audioRef?.current;
    if (!available || !player) {
      setNotice("재생할 소리 데이터가 없습니다.");
      return;
    }
    if (playing || !player.paused) {
      onPauseRequest?.();
      player.pause();
    } else if (!onResumeRequest?.()) {
      void player.play().catch(() => onPauseRequest?.());
    }
  };

  const setPlayerVolume = (nextValue) => {
    const next = Number(nextValue);
    if (onVolumeChange) onVolumeChange(next);
    else setLocalVolume(next);
    if (next > 0 && effectiveMuted) {
      if (onMutedChange) onMutedChange(false);
      else setLocalMuted(false);
    }
  };

  const toggleMute = () => {
    if (onMutedChange) onMutedChange(!effectiveMuted);
    else setLocalMuted(!effectiveMuted);
  };

  return <div className={styles.player} data-playing={playing} data-unavailable={!available}>
    <span className={styles.toast} role="status" aria-live="polite" aria-atomic="true">{notice}</span>
    <audio
      ref={audioRef}
      src={src}
      loop={loop}
      preload={preload}
      aria-label={ariaLabel}
      onLoadedMetadata={(event) => { setDuration(Number.isFinite(event.currentTarget.duration) ? event.currentTarget.duration : 0); setCurrentTime(event.currentTarget.currentTime || 0); }}
      onDurationChange={(event) => setDuration(Number.isFinite(event.currentTarget.duration) ? event.currentTarget.duration : 0)}
      onTimeUpdate={(event) => setCurrentTime(event.currentTarget.currentTime || 0)}
      onPlay={onPlay}
      onEnded={onEnded}
      onCanPlay={onCanPlay}
      onError={onError}
    />
    <button className={styles.playButton} type="button" aria-disabled={!available} data-disabled={!available} onClick={togglePlayback} aria-label={playing ? "일시정지" : "재생"} title={playing ? "일시정지" : "재생"}>
      {playing ? <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5h3v14H8zM14 5h3v14h-3z" /></svg> : <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14l11-7z" /></svg>}
    </button>
    <span className={styles.time} aria-live="off">{formatTime(currentTime)} <span>/</span> {formatTime(duration)}</span>
    <input
      className={styles.seek}
      type="range"
      min="0"
      max={Math.max(duration, 1)}
      step="0.01"
      value={Math.min(currentTime, duration || 0)}
      disabled={!available}
      aria-label={`${ariaLabel} 탐색`}
      style={{ "--audio-progress": `${duration > 0 ? (currentTime / duration) * 100 : 0}%` }}
      onChange={(event) => {
        const nextTime = Number(event.target.value);
        if (audioRef?.current) audioRef.current.currentTime = nextTime;
        setCurrentTime(nextTime);
      }}
    />
    <button className={styles.iconButton} type="button" onClick={toggleMute} aria-label={effectiveMuted || effectiveVolume === 0 ? "음소거 해제" : "음소거"} title={effectiveMuted || effectiveVolume === 0 ? "음소거 해제" : "음소거"}>
      {effectiveMuted || effectiveVolume === 0
        ? <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9v6h4l5 4V5L8 9H4zm12 3 5-5m-5 0 5 5" /></svg>
        : <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9v6h4l5 4V5L8 9H4zm12-1a6 6 0 0 1 0 8m2-11a10 10 0 0 1 0 14" /></svg>}
    </button>
    <input
      className={styles.volume}
      type="range"
      min="0"
      max="1"
      step="0.05"
      value={effectiveMuted ? 0 : effectiveVolume}
      aria-label={`${ariaLabel} 음량`}
      style={{ "--audio-progress": `${effectiveMuted ? 0 : effectiveVolume * 100}%` }}
      onChange={(event) => setPlayerVolume(event.target.value)}
    />
  </div>;
}
