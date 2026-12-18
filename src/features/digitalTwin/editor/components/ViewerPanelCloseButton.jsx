export default function ViewerPanelCloseButton({ panel, onClose, disabled, compact = false, ref }) {
  return <button ref={ref} type="button" data-viewer-action data-viewer-close={compact ? "compact" : "standard"}
    aria-label={`${panel} 닫기`} disabled={disabled} onClick={onClose}>닫기</button>;
}
