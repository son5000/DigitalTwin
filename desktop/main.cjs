const { app, BrowserWindow, dialog, Menu, ipcMain, net } = require("electron");
const { createAlarmMonitor } = require("./alarms.cjs");
const path = require("node:path");
const { execFile } = require("node:child_process");
const { loadConfig, saveConfig, startServer } = require("./server.cjs");

app.setAppUserModelId("kr.co.checklab.checkd.desktop");
const configFile = path.join(app.getPath("userData"), "server.json");
const webPreferences = { sandbox: true, contextIsolation: true, nodeIntegration: false, preload: path.join(__dirname, "preload.cjs") };
const titleBar = process.platform === "win32" ? {
  titleBarStyle: "hidden",
  titleBarOverlay: { color: "#123d8d", symbolColor: "#ffffff", height: 32 },
} : {};
let local;
let monitor, alertWindow;

function publishAlarms(alarms, notify = false, preferred) {
  const win = preferred ?? BrowserWindow.getFocusedWindow()
    ?? (alertWindow && !alertWindow.isDestroyed() ? alertWindow : BrowserWindow.getAllWindows()[0]);
  if (!win || win.isDestroyed()) return;
  if (alertWindow && alertWindow !== win && !alertWindow.isDestroyed()) {
    alertWindow.webContents.send("checkd:alarms", []);
  }
  alertWindow = win;
  if (notify && win.isMinimized()) {
    win.restore();
    win.maximize();
    win.focus();
  }
  win.webContents.send("checkd:alarms", alarms);
}

function startAlarms(config) {
  monitor?.stop();
  publishAlarms([]);
  monitor = createAlarmMonitor({ ...config }, (url, options) => net.fetch(url, options), publishAlarms);
  void monitor.start();
}

function editConfig() {
  execFile(path.join(process.env.SystemRoot, "System32", "notepad.exe"), [configFile], (error) => {
    if (error) dialog.showErrorBox("설정 파일을 열 수 없습니다", configFile);
  });
}

async function launch() {
  let config;
  try { config = loadConfig(configFile); }
  catch (error) {
    dialog.showErrorBox("서버 연결 설정을 확인하세요", error.message + "\n" + configFile + "\n수정 후 앱을 다시 시작하세요.");
    editConfig();
    app.quit();
    return;
  }
  local = await startServer(path.join(process.resourcesPath, "web"), config);
  ipcMain.handle("checkd:server-config", () => ({ ...config }));
  ipcMain.handle("checkd:save-server-config", (_, data) => {
    Object.assign(config, saveConfig(configFile, data));
    startAlarms(config);
    return { ...config };
  });
  ipcMain.on("checkd:alarms-ready", (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (win && (win.isFocused() || !alertWindow || alertWindow === win || alertWindow.isDestroyed())) {
      publishAlarms(monitor?.pending() ?? [], false, win);
    }
  });
  ipcMain.on("checkd:alarm-dismiss", (event, key) => {
    if (event.sender === alertWindow?.webContents) monitor?.dismiss(key);
  });
  app.on("browser-window-focus", (_, win) => {
    if (monitor && win !== alertWindow) publishAlarms(monitor.pending(), false, win);
  });
  Menu.setApplicationMenu(null);
  app.on("web-contents-created", (_, contents) => {
    contents.on("before-input-event", (event, input) => {
      if (input.type === "keyDown" && input.control && input.key === ",") {
        event.preventDefault();
        editConfig();
      }
    });
    const internal = (url) => url.startsWith(local.origin + "/");
    contents.on("will-navigate", (event, url) => { if (!internal(url)) event.preventDefault(); });
    contents.setWindowOpenHandler(({ url }) => internal(url)
      ? { action: "allow", overrideBrowserWindowOptions: { width: 1280, height: 840, webPreferences, ...titleBar } }
      : { action: "deny" });
    contents.on("will-prevent-unload", (event) => {
      const result = dialog.showMessageBoxSync(BrowserWindow.fromWebContents(contents), {
        type: "warning", title: "checkD", message: "작업 중인 창을 닫으시겠습니까?",
        detail: "진행 중인 작업이 중단되고 내보내거나 저장하지 않은 변경사항이 사라질 수 있습니다.",
        buttons: ["계속 작업", "창 닫기"], cancelId: 0, defaultId: 0,
      });
      if (result === 1) event.preventDefault();
    });
  });
  const win = new BrowserWindow({
    title: "checkD", show: false, backgroundColor: "#141c26", webPreferences,
    ...titleBar,
  });
  win.maximize();
  await win.loadURL(local.origin + "/projects");
  win.show();
  startAlarms(config);
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    const win = BrowserWindow.getAllWindows()[0];
    if (win?.isMinimized()) win.restore();
    win?.focus();
  });
  app.on("window-all-closed", () => app.quit());
  app.on("will-quit", () => { monitor?.stop(); local?.server.close(); });
  app.whenReady().then(launch).catch((error) => {
    dialog.showErrorBox("checkD를 시작할 수 없습니다", error.code === "EADDRINUSE"
      ? "로컬 포트 43180을 다른 프로그램이 사용 중입니다. 해당 프로그램을 종료한 후 다시 실행하세요."
      : error.message);
    app.quit();
  });
}
