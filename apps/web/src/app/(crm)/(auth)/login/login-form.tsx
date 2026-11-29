"use client";

import { Suspense, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { authClient, signIn, useSession } from "@/lib/auth-client";
import { useTranslations } from "next-intl";
import { LocaleSwitcher } from "@/components/layout/locale-switcher";

type LoginError = "credentials" | "retry" | "ssoStart" | "ssoFailed";

function LoginForm({ keycloakEnabled, signUpEnabled }: LoginProps) {
  const t = useTranslations("auth.login");
  const router = useRouter();
  const searchParams = useSearchParams();
  const redirectTo = searchParams.get("redirect") || "/home";
  const { data: session, isPending } = useSession();
  const ssoFailed = searchParams.has("error");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<LoginError | null>(null);
  const [loading, setLoading] = useState(false);

  async function handlePostLogin() {
    // Fetch user's workspaces to determine routing
    try {
      const res = await fetch("/api/v1/workspaces");
      if (!res.ok) {
        router.push("/select-workspace");
        return;
      }
      const data = await res.json();
      const workspaces = data.data || [];

      if (workspaces.length === 0) {
        // No workspaces — create one
        router.push("/select-workspace");
      } else if (workspaces.length === 1) {
        // Auto-select the only workspace
        const switchRes = await fetch("/api/v1/workspaces/switch", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ workspaceId: workspaces[0].id }),
        });
        if (switchRes.ok) {
          router.push(redirectTo);
        } else {
          router.push("/select-workspace");
        }
      } else {
        // Multiple workspaces — let user choose
        router.push("/select-workspace");
      }
    } catch {
      router.push(redirectTo);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);

    try {
      const result = await signIn.email({
        email,
        password,
      });

      if (result.error) {
        setError(result.error.code === "INVALID_EMAIL_OR_PASSWORD" || result.error.status === 401 ? "credentials" : "retry");
      } else {
        await handlePostLogin();
      }
    } catch {
      setError("retry");
    } finally {
      setLoading(false);
    }
  }

  async function startKeycloak() {
    setError(null);
    setLoading(true);
    try {
      const result = session
        ? await authClient.oauth2.link({ providerId: "keycloak", callbackURL: "/login?linked=1", errorCallbackURL: "/login?error=keycloak" })
        : await authClient.signIn.oauth2({ providerId: "keycloak", callbackURL: "/home", errorCallbackURL: "/login?error=keycloak", disableRedirect: true });
      if (!result.data?.url || result.error) {
        setError("ssoStart");
      } else {
        window.location.assign(result.data.url);
      }
    } catch {
      setError("ssoStart");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="rounded-2xl border border-foreground/[0.06] dark:border-white/[0.06] bg-foreground/[0.015] dark:bg-white/[0.02] px-8 py-8">
      <div className="mb-3 flex justify-end"><LocaleSwitcher /></div>
      <div className="text-center mb-6">
        <h1 className="text-title-4">{t("title")}</h1>
        <p className="text-body-sm text-muted-foreground/70 mt-1.5">{t("description")}</p>
      </div>

      <form onSubmit={handleSubmit} className="space-y-4">
        {(error || ssoFailed) && (
          <div role="alert" className="rounded-xl bg-destructive/10 px-4 py-2.5 text-[13px] text-destructive">
            {t(`errors.${error ?? "ssoFailed"}`)}
          </div>
        )}
        <div className="space-y-1.5">
          <label htmlFor="email" className="text-label text-muted-foreground">
            {t("email")}
          </label>
          <input
            id="email"
            type="email"
            placeholder="you@example.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
            className="flex h-10 w-full rounded-xl border border-foreground/8 dark:border-white/[0.06] bg-background/60 dark:bg-white/[0.04] px-4 text-[14px] text-foreground placeholder:text-muted-foreground/40 outline-none transition-colors focus:border-foreground/20 dark:focus:border-white/15 focus:ring-0"
          />
        </div>
        <div className="space-y-1.5">
          <label
            htmlFor="password"
            className="text-label text-muted-foreground"
          >
            {t("password")}
          </label>
          <input
            id="password"
            type="password"
            placeholder={t("passwordPlaceholder")}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            className="flex h-10 w-full rounded-xl border border-foreground/8 dark:border-white/[0.06] bg-background/60 dark:bg-white/[0.04] px-4 text-[14px] text-foreground placeholder:text-muted-foreground/40 outline-none transition-colors focus:border-foreground/20 dark:focus:border-white/15 focus:ring-0"
          />
        </div>
        <button
          type="submit"
          disabled={loading}
          className="w-full rounded-full bg-foreground py-2.5 text-[13px] font-medium text-background shadow-[0_1px_4px_rgba(0,0,0,0.1),0_0px_1px_rgba(0,0,0,0.06)] transition-all hover:opacity-80 hover:shadow-[0_2px_8px_rgba(0,0,0,0.15)] disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {t(loading ? "signingIn" : "submit")}
        </button>
      </form>

      {keycloakEnabled && (
        <div className="mt-6 space-y-2 text-center">
          {session && searchParams.has("linked") && <p role="status">{t("ssoLinked")}</p>}
          <button type="button" disabled={isPending || loading} onClick={startKeycloak} className="w-full rounded-full border border-foreground/20 py-2.5 text-[13px] font-medium disabled:opacity-50">
            {t(session ? "linkSso" : "signInSso")}
          </button>
        </div>
      )}

      {signUpEnabled && <p className="mt-6 text-center text-[13px] text-muted-foreground/60">
        {t.rich("signUpPrompt", {
          link: (label) => <Link href="/register" className="text-foreground transition-colors hover:underline">{label}</Link>,
        })}
      </p>}
    </div>
  );
}

type LoginProps = { keycloakEnabled: boolean; signUpEnabled: boolean };

export default function LoginPageForm(props: LoginProps) {
  return (
    <Suspense>
      <LoginForm {...props} />
    </Suspense>
  );
}
