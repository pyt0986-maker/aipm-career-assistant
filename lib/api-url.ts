/**
 * 发布后的分享链接带 ?sharecode=...，API 网关要求同源请求也把该参数放在 URL 上。
 * 只带 Cookie 时网关返回「链接不完整」的 HTML 而不是 JSON，
 * 前端 res.json() 抛错就会被误判成「AI 不可用 / 接口失败」。
 * 五个前端接口（assess / plan / courses/search / feedback / review）统一走这里。
 */

/** 纯函数，便于回归测试：优先 URL 参数，其次 Cookie */
export function buildApiUrl(path: string, search = "", cookie = ""): string {
  const fromUrl = new URLSearchParams(search.replace(/^\?/, "")).get("sharecode");
  const m = cookie.match(/(?:^|;\s*)sharecode=([^;]+)/);
  const sc = fromUrl || (m ? decodeURIComponent(m[1]) : "");
  return sc ? `${path}?sharecode=${encodeURIComponent(sc)}` : path;
}

export function apiUrl(path: string): string {
  if (typeof window === "undefined") return path;
  return buildApiUrl(path, window.location.search, document.cookie);
}
