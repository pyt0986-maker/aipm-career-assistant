import assert from "node:assert/strict";
import test from "node:test";
import { buildApiUrl } from "../lib/api-url.ts";

// 回归：浏览器同源 fetch 不带 URL 上的 sharecode 时，网关返回「链接不完整」HTML，
// 前端解析失败会误报「AI 不可用」。四个接口必须都拼上 sharecode。
test("URL 带 sharecode 时拼到 API 路径上", () => {
  assert.equal(
    buildApiUrl("/api/assess", "?sharecode=MGYYNDNAMC"),
    "/api/assess?sharecode=MGYYNDNAMC"
  );
  assert.equal(
    buildApiUrl("/api/plan", "?foo=1&sharecode=ABC123"),
    "/api/plan?sharecode=ABC123"
  );
});

test("URL 没有但 Cookie 有时也能拼上", () => {
  assert.equal(
    buildApiUrl("/api/feedback", "", "__wb_rsc=x; sharecode=FROMCOOKIE; other=1"),
    "/api/feedback?sharecode=FROMCOOKIE"
  );
});

test("URL 优先于 Cookie，且特殊字符要编码", () => {
  assert.equal(
    buildApiUrl("/api/courses/search", "?sharecode=A%20B", "sharecode=OLD"),
    "/api/courses/search?sharecode=A%20B"
  );
});

test("两者都没有时保持原路径，不拼出空的 sharecode", () => {
  assert.equal(buildApiUrl("/api/assess", "", "__wb_rsc=abc"), "/api/assess");
  assert.equal(buildApiUrl("/api/assess"), "/api/assess");
});

test("四个实际调用点都使用带 sharecode 的地址", async () => {
  const src = await (await import("node:fs/promises")).readFile(
    new URL("../app/page.tsx", import.meta.url),
    "utf8"
  );
  for (const p of ["/api/assess", "/api/plan", "/api/courses/search", "/api/feedback"]) {
    assert.ok(src.includes(`fetch(apiUrl("${p}")`), `${p} 必须走 apiUrl`);
    assert.ok(!src.includes(`fetch("${p}"`), `${p} 不能直连`);
  }
});
