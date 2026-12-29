const listeners = new Set();
let active = null;
const emit = () => listeners.forEach((listener) => listener());
export const subscribeToNavigationGuard = (listener) => { listeners.add(listener); return () => listeners.delete(listener); };
export const getNavigationGuard = () => active;

// Acquired synchronously before the first save await, shared by the router and dialog.
export function beginProtectedSave(message, { title, help, inlineProgress = false } = {}) {
  if (typeof window === "undefined") return { update() {}, release() {} };
  if (active) throw new Error("다른 서버 저장이 진행 중입니다. 완료 후 다시 시도하세요.");
  const url = window.location.href, historyState = window.history.state;
  const beforeUnload = (event) => { event.preventDefault(); event.returnValue = ""; };
  window.addEventListener("beforeunload", beforeUnload);
  active = { message, title, help, inlineProgress, navigationBlocked: false, url, historyState };
  emit();
  let released = false;
  return {
    update(next) { if (!released) { active = { ...active, message: next }; emit(); } },
    release() {
      if (released) return;
      released = true;
      window.removeEventListener("beforeunload", beforeUnload);
      active = null;
      emit();
    },
  };
}

// Allow React and the browser to show the modal before synchronous serialization.
export function showProtectedProgress() {
  return new Promise((resolve) => {
    let frame;
    const finish = () => { clearTimeout(timer); if (frame !== undefined) cancelAnimationFrame(frame); resolve(); };
    const timer = setTimeout(finish, 100); // Background tabs can suspend animation frames.
    if (typeof requestAnimationFrame === "function") frame = requestAnimationFrame(() => setTimeout(finish, 0));
    else { clearTimeout(timer); setTimeout(resolve, 0); }
  });
}

export function allowAppNavigation() {
  if (!active) return true;
  active = { ...active, navigationBlocked: true };
  emit();
  return false;
}

export function allowHistoryNavigation() {
  if (!active) return true;
  // popstate arrives after history traversal. Restore the save route before React
  // can unmount it. No extra history entry is added for blocked in-app links.
  if (window.location.href !== active.url) window.history.pushState(active.historyState, "", active.url);
  return allowAppNavigation();
}
