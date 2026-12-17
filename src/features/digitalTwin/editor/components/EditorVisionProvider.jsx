import useSensorProjectionFrames from "../store/useSensorProjectionFrames";
import { EditorVisionFrames, editorVisionSensors } from "../store/editorVisionFrames";

// Share one polling cycle across the scene, the camera preview and the texture editor.
export default function EditorVisionProvider({ sensors, equipmentId, children }) {
  const cameras = editorVisionSensors(sensors, equipmentId);
  const frames = useSensorProjectionFrames(cameras, false, { diagnostics: true });
  return <EditorVisionFrames.Provider value={frames}>{children}</EditorVisionFrames.Provider>;
}
