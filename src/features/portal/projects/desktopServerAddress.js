export function readDesktopServerAddress(config = {}) {
  const address = config.VITE_PROJECT_API_BASE || config.VITE_MONITORING_API_BASE;
  if (address) {
    try {
      const url = new URL(address);
      return { ip: url.hostname, port: url.port || (url.protocol === "https:" ? "443" : "80"), protocol: url.protocol };
    } catch { /* Start with empty fields for an invalid saved address. */ }
  }
  return { ip: "", port: "", protocol: "http:" };
}

export function createDesktopServerConfig({ ip, port, protocol = "http:" }) {
  if (!ip.trim() && !port.trim()) return { VITE_PROJECT_API_BASE: "", VITE_MONITORING_API_BASE: "" };
  const parts = ip.trim().split(".");
  if (parts.length !== 4 || parts.some((part) => !/^\d{1,3}$/.test(part) || Number(part) > 255)) {
    throw new Error("올바른 IPv4 주소를 입력하세요.");
  }
  if (!/^\d{1,5}$/.test(port.trim()) || Number(port) < 1 || Number(port) > 65535) {
    throw new Error("포트번호는 1~65535 사이의 숫자로 입력하세요.");
  }
  const host = parts.map(Number).join(".");
  const origin = `${protocol === "https:" ? "https:" : "http:"}//${host}:${Number(port)}`;
  const api = origin + "/api";
  return { VITE_PROJECT_API_BASE: api + "/v1", VITE_MONITORING_API_BASE: api + "/fe/v1" };
}
