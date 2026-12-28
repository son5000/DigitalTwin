const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("checkDDesktop", {
  getServerConfig: () => ipcRenderer.invoke("checkd:server-config"),
  saveServerConfig: (config) => ipcRenderer.invoke("checkd:save-server-config", config),
});
