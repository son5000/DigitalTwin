import { useMemo } from "react";
import { enclosureSpace, spaceLabel } from "../model/enclosureSpace.js";
import { sensorCapabilityLabel, sortSensorsForEditing } from "../model/equipmentDetailModel.js";
import { connectionFor, isSyntheticUltrasonic } from "../model/sensorConnections.js";
import { sensorsInSpace } from "../model/ultrasonicPlacement.js";
import styles from "./EnclosureSpaceInfo.module.css";

export default function EnclosureSpaceInfo({ equipment, target, sensors }) {
  const space = useMemo(() => enclosureSpace(equipment, target), [equipment, target]);
  const members = useMemo(() => sortSensorsForEditing(sensorsInSpace(sensors, equipment, space)),
    [equipment, sensors, space]);
  if (!equipment?.enclosure?.enabled) return null;
  const label = spaceLabel(space);
  if (!members.length) return <div className={styles.space}>{label}{space.physicalKey && " · 배치 센서 없음"}</div>;
  return <details className={styles.space}>
    <summary>{label} · 배치 센서 {members.length}개</summary>
    <ul>{members.map((sensor) => {
      const connection = connectionFor(sensor, "ULTRASONIC");
      return <li key={sensor.id}>
        <span>{sensor.name || "이름 없는 센서"}</span>
        <span>{sensorCapabilityLabel(sensor)}{(isSyntheticUltrasonic(connection) || connection?.dataSource === "DEMO") && " · 시험용"}</span>
      </li>;
    })}</ul>
  </details>;
}
