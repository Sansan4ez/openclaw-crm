export function crmKeycloakProfile(value: unknown) {
  if (!value || typeof value !== "object") return null;
  const p = value as Record<string, unknown>;
  if (!Array.isArray(p.groups) || !p.groups.includes("openclaw-crm-users") ||
      typeof p.sub !== "string" || !p.sub || typeof p.email !== "string" || !p.email) return null;
  return {
    id: p.sub,
    email: p.email,
    name: typeof p.name === "string" && p.name ? p.name : p.email,
    emailVerified: p.email_verified === true,
  };
}
