class UiRequestError extends Error {
  constructor(readonly code: unknown) {
    super("CRM request failed");
  }
}

export async function requireOk(response: Response) {
  if (!response.ok) {
    const data = await response.json().catch(() => null);
    throw new UiRequestError(data?.error?.code);
  }
  return response;
}

/** Only allow known codes into the UI; never render a server message. */
export type UiErrorKey<Fallback extends string> = "invalid" | "unauthorized" | "forbidden" | "notFound" | Fallback;

export function uiErrorKey<Fallback extends string>(error: unknown, fallback: Fallback): UiErrorKey<Fallback> {
  const code = error instanceof UiRequestError ? error.code : undefined;
  switch (code) {
    case "BAD_REQUEST": return "invalid";
    case "UNAUTHORIZED": return "unauthorized";
    case "FORBIDDEN": return "forbidden";
    case "NOT_FOUND": return "notFound";
    default: return fallback;
  }
}
