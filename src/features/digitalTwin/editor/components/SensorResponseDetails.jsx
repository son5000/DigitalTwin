import styles from "./MonitoringSettingsPanel.module.css";

export default function SensorResponseDetails({ title, response }) {
  if (!response) return null;
  return <details className={styles.sensorResponse}>
    <summary>{title} · HTTP {response.status}</summary>
    {response.requestId && <small>요청 ID {response.requestId}</small>}
    <pre>{JSON.stringify(response.body, null, 2)}</pre>
  </details>;
}
