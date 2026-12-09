import { createWorkBuddyCloud } from "@tencent-ai/workbuddy-cloud-sdk";
import type { Database } from "./database.types";

/**
 * 应用公开配置，来自 workbuddy_cloud_service 的 activate 返回值 publicConfig
 * （2026-12-09 为本应用 wbapp_9QnZxvsFu8cCAZlN4G4Xjo 激活时取得）。
 *
 * 这三个值都是面向终端用户的公开值：publishableKey 只标识「哪个应用」，
 * 本身不带任何权限，服务端还会按浏览器 Origin 做精确匹配校验。
 * 真正的数据面凭证留在服务端，从不进入前端代码。
 *
 * 若日后重新发布换了域名，必须重新取一次 publicConfig 更新这里，
 * 不要凭印象改域名，也不要从 window.location 推导。
 */
export const PUBLIC_CONFIG = {
  endpoint: "https://aipm-career-assistant.app.workbuddy.host",
  oauthRelayBaseUrl: "https://www.workbuddy.cn/v2/as/genie-baas/oauth",
  publishableKey: "wbpk_9QnZxvsFu8cCAZlN4G4Xjo_q08hZ4NdpFhpXWcUJWwrL3tVVKfNWmcX",
} as const;

type CloudClient = ReturnType<typeof createWorkBuddyCloud<Database>>;

let client: CloudClient | null = null;

/** 全应用只初始化一次；做成懒加载，避免 Next.js 服务端预渲染时触碰浏览器存储。 */
export function getCloud(): CloudClient {
  if (!client) {
    client = createWorkBuddyCloud<Database>({
      endpoint: PUBLIC_CONFIG.endpoint,
      oauthRelayBaseUrl: PUBLIC_CONFIG.oauthRelayBaseUrl,
      publishableKey: PUBLIC_CONFIG.publishableKey,
    });
  }
  return client;
}
