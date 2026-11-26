import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { genericOAuth, keycloak } from "better-auth/plugins/generic-oauth";
import { crmKeycloakProfile } from "./crm-keycloak";
import { db } from "@/db";
import * as schema from "@/db/schema";

const secret = process.env.BETTER_AUTH_SECRET?.trim();
if (process.env.NEXT_PHASE !== "phase-production-build" &&
    (!secret || secret.length < 32 || secret === "change-me-to-a-random-secret-at-least-32-chars")) {
  throw new Error("Set a random BETTER_AUTH_SECRET of at least 32 characters");
}

const issuer = process.env.KEYCLOAK_ISSUER?.trim().replace(/\/$/, "");
const clientSecret = process.env.KEYCLOAK_CLIENT_SECRET?.trim();
const keycloakEnabled = !!(issuer && clientSecret);
if (process.env.NEXT_PHASE !== "phase-production-build" &&
    ((!!issuer !== !!clientSecret) || (issuer && new URL(issuer).protocol !== "https:"))) {
  throw new Error("Configure both KEYCLOAK_ISSUER (HTTPS) and KEYCLOAK_CLIENT_SECRET, or neither");
}

export const auth = betterAuth({
  account: {
    encryptOAuthTokens: true,
    accountLinking: { disableImplicitLinking: true },
  },
  plugins: [genericOAuth({
    config: keycloakEnabled ? [{
      ...keycloak({
        issuer: issuer!,
        clientId: "openclaw-crm",
        clientSecret: clientSecret!,
        pkce: true,
        scopes: ["openid", "profile", "email"],
        disableSignUp: true,
      }),
      async getUserInfo({ accessToken }) {
        if (!accessToken) return null;
        const response = await fetch(`${issuer}/protocol/openid-connect/userinfo`, {
          headers: { Authorization: `Bearer ${accessToken}` },
          cache: "no-store",
          redirect: "error",
          signal: AbortSignal.timeout(5_000),
        }).catch(() => null);
        if (!response?.ok) return null;
        return crmKeycloakProfile(await response.json().catch(() => null));
      },
    }] : [],
  })],
  baseURL: process.env.BETTER_AUTH_URL || process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3001",
  secret,
  trustedOrigins: (process.env.TRUSTED_ORIGINS || "").split(",").filter(Boolean),
  database: drizzleAdapter(db, {
    provider: "pg",
    schema: {
      user: schema.users,
      session: schema.sessions,
      account: schema.accounts,
      verification: schema.verifications,
    },
  }),
  emailAndPassword: {
    enabled: true,
    disableSignUp: process.env.DISABLE_PASSWORD_SIGNUP === "true",
  },
  socialProviders: {
    github: {
      clientId: process.env.GITHUB_CLIENT_ID || "",
      clientSecret: process.env.GITHUB_CLIENT_SECRET || "",
      enabled: !!(process.env.GITHUB_CLIENT_ID && process.env.GITHUB_CLIENT_SECRET),
    },
    google: {
      clientId: process.env.GOOGLE_CLIENT_ID || "",
      clientSecret: process.env.GOOGLE_CLIENT_SECRET || "",
      enabled: !!(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET),
    },
  },
  session: {
    expiresIn: 60 * 60 * 24 * 7, // 7 days
    updateAge: 60 * 60 * 24, // 1 day
  },
});

export type Session = typeof auth.$Infer.Session;
