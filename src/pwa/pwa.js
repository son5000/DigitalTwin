const listeners = new Set();
let deferredPrompt = null;
let snapshot = { available: false, installed: false };
let initialized = false;
const publish = (changes) => { snapshot = { ...snapshot, ...changes }; listeners.forEach((listener) => listener()); };
export const subscribeInstall = (listener) => { listeners.add(listener); return () => listeners.delete(listener); };
export const getInstallState = () => snapshot;

export function initializePwa() {
  if (initialized) return;
  initialized = true;
  const standalone = window.matchMedia("(display-mode: standalone)");
  publish({ installed: standalone.matches || navigator.standalone === true });
  standalone.addEventListener("change", () => publish({ installed: standalone.matches || navigator.standalone === true }));
  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    deferredPrompt = event;
    publish({ available: true });
  });
  window.addEventListener("appinstalled", () => {
    deferredPrompt = null;
    publish({ available: false, installed: true });
  });
  if (import.meta.env.PROD && window.isSecureContext && "serviceWorker" in navigator) {
    const register = () => navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" })
      .catch((error) => console.warn("[PWA] 오프라인 안내를 준비하지 못했습니다.", error));
    if (document.readyState === "complete") void register();
    else window.addEventListener("load", register, { once: true });
  }
}

export async function requestAppInstall() {
  const prompt = deferredPrompt;
  if (!prompt) return "unavailable";
  deferredPrompt = null;
  publish({ available: false });
  await prompt.prompt();
  return (await prompt.userChoice).outcome;
}
