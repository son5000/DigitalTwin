const { app, BrowserWindow, dialog, Menu } = require("electron");
const path = require("node:path");
const { execFile } = require("node:child_process");
const { loadConfig, startServer } = require("./server.cjs");

app.setAppUserModelId("kr.co.checklab.checkd.desktop");
const configFile = path.join(app.getPath("userData"), "server.json");
const webPreferences = { sandbox: true, contextIsolation: true, nodeIntegration: false };
let local;

function editConfig() {
  execFile(path.join(process.env.SystemRoot, "System32", "notepad.exe"), [configFile], (error) => {
    if (error) dialog.showErrorBox("설정 파일을 열 수 없습니다", configFile);
  });
}

function createMenu() {
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: "checkD", submenu: [
      { label: "서버 연결 설정…", click: editConfig },
      { label: "오프라인 사용 안내", click: () => dialog.showMessageBox({
        title: "checkD", message: "현장 PC에서 실행 중입니다.",
        detail: [
          "로컬 주소  " + local.origin,
          "작업을 보관하려면 종료 전에 프로젝트를 ZIP 파일로 내보내세요. 다시 열 때는 프로젝트 목록에서 가져오세요.",
          "내부망 서버를 사용하려면 ‘서버 연결 설정’에서 프로젝트와 관측 API 주소를 입력한 후 앱을 다시 시작하세요. 오프라인에서는 두 주소를 비워 두세요.",
        ].join("\n\n"),
      }) },
      { type: "separator" },
      { label: "창 닫기", role: "close" },
      { label: "종료", role: "quit" },
    ] },
    { label: "편집", submenu: [
      { label: "실행 취소", role: "undo" }, { label: "다시 실행", role: "redo" },
      { type: "separator" }, { label: "잘라내기", role: "cut" }, { label: "복사", role: "copy" },
      { label: "붙여넣기", role: "paste" }, { label: "전체 선택", role: "selectAll" },
    ] },
    { label: "보기", submenu: [{ label: "전체 화면", role: "togglefullscreen" }] },
  ]));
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
  createMenu();
  app.on("web-contents-created", (_, contents) => {
    const internal = (url) => url.startsWith(local.origin + "/");
    contents.on("will-navigate", (event, url) => { if (!internal(url)) event.preventDefault(); });
    contents.setWindowOpenHandler(({ url }) => internal(url)
      ? { action: "allow", overrideBrowserWindowOptions: { width: 1280, height: 840, webPreferences } }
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
  const win = new BrowserWindow({ title: "checkD", show: false, backgroundColor: "#141c26", webPreferences });
  win.maximize();
  await win.loadURL(local.origin + "/projects");
  win.show();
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
  app.on("will-quit", () => local?.server.close());
  app.whenReady().then(launch).catch((error) => {
    dialog.showErrorBox("checkD를 시작할 수 없습니다", error.code === "EADDRINUSE"
      ? "로컬 포트 43180을 다른 프로그램이 사용 중입니다. 해당 프로그램을 종료한 후 다시 실행하세요."
      : error.message);
    app.quit();
  });
}
