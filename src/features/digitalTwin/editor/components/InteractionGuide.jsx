import { useContext, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { ViewerOverlayContext } from "./viewerOverlayContext";
import styles from "./InteractionGuide.module.css";

export default function InteractionGuide({ message }) {
  const viewer = useContext(ViewerOverlayContext);
  const [visible, setVisible] = useState(true);
  useEffect(() => {
    const timer = setTimeout(() => setVisible(false), 2500);
    return () => clearTimeout(timer);
  }, []);
  return visible ? createPortal(<div className={styles.guide} data-viewer-popup={viewer ? true : undefined} role="status">{message}</div>, document.body) : null;
}
