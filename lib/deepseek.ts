/**
 * DeepSeek 服务端调用封装
 *
 * 安全边界：
 * - 只在服务端调用，Key 从 process.env.DEEPSEEK_API_KEY 读取，绝不返回前端。
 * - 强约束 JSON 输出（response_format: json_object），解析失败抛错由调用方降级。
 * - 使用 Flash 的非思考模式生成结构化结果。
 */
const API_URL = "https://api.deepseek.com/chat/completions";
const MODEL = "deepseek-flash";

export function hasApiKey(): boolean {
  return Boolean(process.env.DEEPSEEK_API_KEY && process.env.DEEPSEEK_API_KEY.trim());
}

/** 调用 DeepSeek，返回解析后的 JSON 对象；任何失败都抛错，由调用方走本地降级 */
export async function callDeepSeekJSON<T>(system: string, user: string, timeoutMs = 20000): Promise<T> {
  if (!hasApiKey()) throw new Error("NO_API_KEY");
  const key = process.env.DEEPSEEK_API_KEY!.trim();

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs); // 默认 20s；实时搜课会传更短的超时

  let text: string;
  try {
    const res = await fetch(API_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${key}`,
      },
      body: JSON.stringify({
        model: MODEL,
        messages: [
          { role: "system", content: system },
          { role: "user", content: user },
        ],
        response_format: { type: "json_object" },
        thinking: { type: "disabled" },
        temperature: 0.2,
        max_tokens: 2048,
      }),
      signal: controller.signal,
    });

    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new Error(`API_HTTP_${res.status}: ${body.slice(0, 160)}`);
    }

    const data = await res.json();
    text = data?.choices?.[0]?.message?.content ?? "";
    if (!text.trim()) throw new Error("EMPTY_RESPONSE");
  } finally {
    clearTimeout(timeout);
  }

  // JSON 模式下偶发空串或被截断，解析失败即抛错降级
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new Error("INVALID_JSON");
  }
}
