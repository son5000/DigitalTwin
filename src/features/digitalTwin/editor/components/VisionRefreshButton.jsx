export default function VisionRefreshButton({ frame, onRefresh, disabled = false }) {
  return <div>
    <button type="button" disabled={disabled || frame?.loading} onClick={onRefresh}>
      {frame?.loading ? "이미지 불러오는 중…" : "최신 이미지 불러오기"}
    </button>
    {frame?.error && <p role="alert">{frame.error}</p>}
  </div>;
}
