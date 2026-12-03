import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import styles from "./ViewerButtonFeedback.module.css";

export default function ViewerButtonFeedback({ children }) {
  const [ripple, setRipple] = useState(null);
  useEffect(() => {
    const clear = () => setRipple(null);
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    reducedMotion.addEventListener("change", clear);
    window.addEventListener("scroll", clear, true);
    window.addEventListener("resize", clear);
    return () => {
      reducedMotion.removeEventListener("change", clear);
      window.removeEventListener("scroll", clear, true);
      window.removeEventListener("resize", clear);
    };
  }, []);
  useEffect(() => {
    if (!ripple) return;
    const timer = setTimeout(() => setRipple(null), 600);
    return () => clearTimeout(timer);
  }, [ripple]);
  function showRipple(event) {
    const button = event.target.closest?.("button[data-viewer-action], [data-viewer-actions] > button");
    if (!button || button.matches(':disabled, [aria-disabled="true"], [data-viewer-overlay]')
      || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const keyboard = event.type === "keydown";
    if (keyboard ? event.repeat || !["Enter", " "].includes(event.key) : event.button !== 0 || !event.isPrimary) return;
    const rect = button.getBoundingClientRect();
    const computed = getComputedStyle(button);
    const x = keyboard ? rect.width / 2 : event.clientX - rect.left;
    const y = keyboard ? rect.height / 2 : event.clientY - rect.top;
    const size = 2 * Math.hypot(Math.max(x, rect.width - x), Math.max(y, rect.height - y));
    setRipple({ id: performance.now(), left: rect.left, top: rect.top, width: rect.width, height: rect.height,
      borderRadius: computed.borderRadius, color: computed.color, x, y, size });
  }
  return <div className={styles.scope} onPointerDownCapture={showRipple} onKeyDownCapture={showRipple}>
    {children}
    {ripple && createPortal(<span key={ripple.id} className={styles.rippleClip} aria-hidden="true"
      style={{ left: ripple.left, top: ripple.top, width: ripple.width, height: ripple.height, borderRadius: ripple.borderRadius, color: ripple.color }}>
      <span className={styles.ripple} style={{ left: ripple.x, top: ripple.y, width: ripple.size, height: ripple.size }}
        onAnimationEnd={() => setRipple(null)} />
    </span>, document.body)}
  </div>;
}
