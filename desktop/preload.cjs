const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("checkDDesktop", {
  getServerConfig: () => ipcRenderer.invoke("checkd:server-config"),
  onAlarms: (listener) => {
    const receive = (_, alarms) => listener(alarms);
    ipcRenderer.on("checkd:alarms", receive);
    ipcRenderer.send("checkd:alarms-ready");
    return () => ipcRenderer.removeListener("checkd:alarms", receive);
  },
  dismissAlarm: (key) => ipcRenderer.send("checkd:alarm-dismiss", key),
  saveServerConfig: (config) => ipcRenderer.invoke("checkd:save-server-config", config),
});
