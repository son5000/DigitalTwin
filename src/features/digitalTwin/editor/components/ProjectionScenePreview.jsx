import { useLayoutEffect, useRef, useState } from "react";
import styles from "./ImageTransformEditor.module.css";

export default function ProjectionScenePreview({ controller, equipmentId, sensorId, projection, onPick }) {
  const canvas = useRef(null);
  const request = useRef(null);
  const [direction, setDirection] = useState("original");
  const [ready, setReady] = useState(false);
  const [picking, setPicking] = useState(false);
  const [notice, setNotice] = useState("");
  useLayoutEffect(() => {
    let stop, retry, drawn = false;
    request.current = {
      canvas: canvas.current, sensorId, equipmentId,
      ready() {
        if (drawn) return;
        drawn = true;
        setReady(true);
        setNotice("");
      },
      fail(error) {
        console.error("[PROJECTION_PREVIEW]", error);
        clearTimeout(warning);
        setReady(false);
        setNotice("3D 화면을 표시할 수 없습니다.");
      },
    };
    function connect() {
      stop = controller?.current?.watchProjectionPreview?.(request.current);
      if (!stop && controller) retry = setTimeout(connect, 300);
    }
    connect();
    const warning = setTimeout(() => {
      if (!drawn) setNotice("3D 화면을 확인할 수 없습니다. 적용면 설정을 확인하세요.");
    }, 6000);
    return () => { clearTimeout(retry); clearTimeout(warning); stop?.(); };
  }, [controller, equipmentId, sensorId]);
  useLayoutEffect(() => {
    Object.assign(request.current, { projection, direction });
  }, [projection, direction, controller, equipmentId, sensorId]);

  function pick(event) {
    if (!picking || !onPick) return;
    const selection = controller.current?.pickProjectionSurface?.(equipmentId, event, canvas.current);
    if (!selection) { setNotice("설비 표면을 다시 선택하세요."); return; }
    onPick(selection);
    setPicking(false);
    setNotice("");
  }

  return <div className={styles.previewPanel}>
    <div className={styles.panelTitle}>
      <strong>3D 적용 결과</strong>
      <select aria-label="3D 미리보기 시점" disabled={!ready} value={direction} onChange={(event) => setDirection(event.target.value)}>
        <option value="original">현재 시점</option>
        <option value="front">정면</option><option value="back">뒷면</option>
        <option value="left">왼쪽</option><option value="right">오른쪽</option><option value="top">위쪽</option>
      </select>
      {onPick && <button type="button" disabled={!ready} aria-pressed={picking}
        onClick={() => { setPicking(!picking); setNotice(""); }}>{picking ? "선택 취소" : "화면에서 면 선택"}</button>}
    </div>
    <div className={styles.worldView}>
      <canvas ref={canvas} aria-label="현재 설비의 3D 화면" data-picking={picking && Boolean(onPick)} onClick={pick} />
      {(notice || !ready || (picking && onPick)) && <span role="status">{notice || (ready ? "적용할 표면을 클릭하세요." : "3D 화면을 기다리는 중입니다.")}</span>}
    </div>
  </div>;
}
