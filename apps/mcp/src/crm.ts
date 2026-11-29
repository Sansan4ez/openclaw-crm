import { UserError } from "fastmcp";
import { z } from "zod";

const restError = z.object({ error: z.object({
  code: z.string().regex(/^[A-Z][A-Z0-9_]{0,63}$/),
  message: z.string(),
}) });
const dataEnvelope = z.object({ data: z.unknown() });

export function crmOrigin(value: string): URL {
  const url = new URL(value);
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.href !== `${url.origin}/`) {
    throw new Error("CRM_BASE_URL must be an HTTP(S) origin without credentials or a path");
  }
  return url;
}

export type CrmMethod = "GET" | "POST" | "PATCH" | "DELETE";

export function makeCrmClient(baseUrl: string) {
  const base = crmOrigin(baseUrl);
  return async function call<T>(
    authorization: string,
    method: CrmMethod,
    path: string,
    schema: z.ZodType<T>,
    body?: object,
    signal?: AbortSignal,
  ): Promise<T> {
    let status: number;
    let ok: boolean;
    let payload: unknown;
    try {
      const response = await fetch(new URL(`/api/v1/${path}`, base), {
        method,
        headers: { authorization, accept: "application/json", ...(body && { "content-type": "application/json" }) },
        body: body === undefined ? undefined : JSON.stringify(body),
        redirect: "manual",
        cache: "no-store",
        signal: AbortSignal.any([AbortSignal.timeout(10_000), ...(signal ? [signal] : [])]),
      });
      ({ status, ok } = response);
      payload = await response.json().catch(() => undefined);
    } catch {
      throw new UserError("CRM is unavailable or the request timed out", { error: { code: "CRM_UNAVAILABLE" } });
    }

    if (!ok) {
      // Only the REST client-error envelope is safe to surface. Never include
      // an upstream 5xx body, malformed response, redirect or exception.
      const parsed = restError.safeParse(payload);
      const upstream = status >= 400 && status < 500 && parsed.success ? parsed.data.error : undefined;
      const code = upstream?.code ?? (status >= 500 ? "CRM_UNAVAILABLE" : "CRM_HTTP_ERROR");
      const message = upstream?.message.replace(/oc_sk_[a-f0-9]+/gi, "[redacted]").split(/[\r\n]/, 1)[0].slice(0, 300)
        || (status >= 500 ? "CRM is unavailable" : "CRM rejected the request");
      throw new UserError(`CRM HTTP ${status} (${code}): ${message}`, { error: { status, code, message } });
    }

    const envelope = dataEnvelope.safeParse(payload);
    const parsed = schema.safeParse(envelope.success ? envelope.data.data : undefined);
    if (!parsed.success) {
      throw new UserError("CRM returned an unexpected response", { error: { code: "CRM_INVALID_RESPONSE" } });
    }
    return parsed.data;
  };
}
