"use client";

import { useState, useEffect } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { Loader2, Plus, Trash2, Copy, Check, AlertTriangle } from "lucide-react";
import { useTranslations } from "next-intl";
import { SettingsErrorAlert, SettingsLoading, useSettingsDate, type SettingsError } from "@/components/settings/settings-feedback";
import { requireOk, uiErrorKey } from "@/i18n/ui-request";
import type { ApiScope } from "@/lib/api-policy";

const scopeOptions = {
  "crm:read": "read",
  "crm:write": "write",
  "workspace:admin": "admin",
  "ai:chat": "chat",
} as const satisfies Record<ApiScope, string>;

interface ApiKey {
  id: string;
  keyPrefix: string;
  name: string;
  scopes: string[];
  expiresAt: string | null;
  lastUsedAt: string | null;
  createdAt: string;
}

export default function ApiKeysPage() {
  const t = useTranslations("settings");
  const common = useTranslations("common");
  const date = useSettingsDate();
  const [keys, setKeys] = useState<ApiKey[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<SettingsError | null>(null);
  const [dialogError, setDialogError] = useState<SettingsError | null>(null);

  // Create dialog
  const [showCreate, setShowCreate] = useState(false);
  const [newName, setNewName] = useState("");
  const [scopes, setScopes] = useState<ApiScope[]>([]);
  const [creating, setCreating] = useState(false);

  // Key reveal dialog
  const [revealedKey, setRevealedKey] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  // Revoke dialog
  const [revokeTarget, setRevokeTarget] = useState<ApiKey | null>(null);
  const [revoking, setRevoking] = useState(false);

  async function fetchKeys() {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await requireOk(await fetch("/api/v1/api-keys"));
      const data = await res.json();
      setKeys(data.data?.api_keys ?? []);
    } catch (error) {
      setLoadError(uiErrorKey(error, "loadKeys"));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    fetchKeys();
  }, []);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!newName.trim() || !scopes.length) return;
    setCreating(true);
    setDialogError(null);
    try {
      const res = await fetch("/api/v1/api-keys", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: newName.trim(), scopes }),
      });
      const data = await (await requireOk(res)).json();
      setRevealedKey(data.data.key);
      setNewName("");
      setScopes([]);
      setShowCreate(false);
      fetchKeys();
    } catch (error) {
      setDialogError(uiErrorKey(error, "createKey"));
    } finally {
      setCreating(false);
    }
  }

  async function handleRevoke() {
    if (!revokeTarget) return;
    setRevoking(true);
    setDialogError(null);
    try {
      const res = await fetch(`/api/v1/api-keys/${revokeTarget.id}`, {
        method: "DELETE",
      });
      await requireOk(res);
      setKeys((prev) => prev.filter((k) => k.id !== revokeTarget.id));
      setRevokeTarget(null);
    } catch (error) {
      setDialogError(uiErrorKey(error, "revokeKey"));
    } finally {
      setRevoking(false);
    }
  }

  async function handleCopy() {
    if (!revealedKey) return;
    setDialogError(null);
    try {
      await navigator.clipboard.writeText(revealedKey);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setDialogError("copy");
    }
  }

  return (
    <div className="max-w-2xl">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">{t("keys.title")}</h1>
          <p className="text-sm text-muted-foreground mt-1">
            {t("keys.description")}
          </p>
        </div>
        <Button onClick={() => { setDialogError(null); setShowCreate(true); }}>
          <Plus className="mr-1 h-4 w-4" />
          {t("keys.createTitle")}
        </Button>
      </div>

      <SettingsErrorAlert error={loadError} />
      {loading ? <SettingsLoading /> : !loadError && (
        <div className="border rounded-lg overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b bg-muted/50">
                <th className="px-4 py-3 text-left font-medium">{t("keys.name")}</th>
                <th className="px-4 py-3 text-left font-medium">{t("keys.key")}</th>
                <th className="px-4 py-3 text-left font-medium">{t("created")}</th>
                <th className="px-4 py-3 text-left font-medium">{t("keys.lastUsed")}</th>
                <th className="px-4 py-3 text-right font-medium">{t("actions")}</th>
              </tr>
            </thead>
            <tbody>
              {keys.map((key) => (
                <tr key={key.id} className="border-b last:border-0">
                  <td className="px-4 py-3">
                    <span className="font-medium">{key.name}</span>
                    {key.expiresAt && (
                      <Badge variant="outline" className="ml-2 text-xs">
                        {t("keys.expires", { date: date(key.expiresAt) })}
                      </Badge>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    <code className="rounded bg-muted px-2 py-1 text-xs">
                      {key.keyPrefix}
                    </code>
                  </td>
                  <td className="px-4 py-3 text-muted-foreground">
                    {date(key.createdAt)}
                  </td>
                  <td className="px-4 py-3 text-muted-foreground">
                    {key.lastUsedAt
                      ? date(key.lastUsedAt)
                      : t("keys.neverUsed")}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={t("keys.revokeLabel", { name: key.name })}
                      onClick={() => { setDialogError(null); setRevokeTarget(key); }}
                      className="h-8 w-8 text-muted-foreground hover:text-destructive"
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {keys.length === 0 && (
            <div className="px-4 py-8 text-center text-sm text-muted-foreground">
              {t("keys.empty")}
            </div>
          )}
        </div>
      )}

      {/* Create dialog */}
      <Dialog open={showCreate} onOpenChange={setShowCreate}>
        <DialogContent closeLabel={common("close")} className="max-h-[90dvh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{t("keys.createTitle")}</DialogTitle>
            <DialogDescription>
              {t("keys.createDescription")}
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreate}>
            <div className="space-y-4 py-4">
              <div className="space-y-2">
                <Label htmlFor="key-name">{t("keys.name")}</Label>
                <Input
                  id="key-name"
                  placeholder={t("keys.namePlaceholder")}
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  autoFocus
                />
              </div>
              <fieldset className="space-y-1">
                <legend className="text-sm font-medium">{t("keys.scopes")}</legend>
                {(Object.keys(scopeOptions) as ApiScope[]).map((scope) => (
                  <label key={scope} className="flex items-center gap-2 text-sm">
                    <input type="checkbox" checked={scopes.includes(scope)} onChange={(event) => {
                      const checked = event.target.checked;
                      setScopes((current) => checked ? [...current, scope] : current.filter((item) => item !== scope));
                    }} />
                    {t(`keys.scopeLabels.${scopeOptions[scope]}`)}
                  </label>
                ))}
              </fieldset>
            </div>
            <SettingsErrorAlert error={showCreate ? dialogError : null} />
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setShowCreate(false)}
              >
                {common("cancel")}
              </Button>
              <Button type="submit" disabled={creating || !newName.trim() || !scopes.length}>
                {creating && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}
                {t("create")}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Key reveal dialog */}
      <Dialog
        open={!!revealedKey}
        onOpenChange={() => {
          setRevealedKey(null);
          setCopied(false);
        }}
      >
        <DialogContent closeLabel={common("close")} className="max-h-[90dvh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{t("keys.createdTitle")}</DialogTitle>
            <DialogDescription>
              {t("keys.revealDescription")}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-4">
            <div className="flex items-center gap-2 rounded-md border bg-muted p-3">
              <code className="flex-1 break-all text-sm">{revealedKey}</code>
              <Button
                variant="ghost"
                size="icon"
                aria-label={t(copied ? "copied" : "keys.copyKey")}
                onClick={handleCopy}
                className="h-8 w-8 shrink-0"
              >
                {copied ? (
                  <Check className="h-4 w-4 text-green-500" />
                ) : (
                  <Copy className="h-4 w-4" />
                )}
              </Button>
            </div>
            <div className="flex items-start gap-2 rounded-md border border-yellow-500/30 bg-yellow-500/10 p-3 text-sm">
              <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0 text-yellow-600" />
              <span>
                {t.rich("keys.revealWarning", {
                  code: () => <code className="break-all text-xs">Authorization: Bearer {"<key>"}</code>,
                })}
              </span>
            </div>
          </div>
          <SettingsErrorAlert error={revealedKey ? dialogError : null} />
          <DialogFooter>
            <Button
              onClick={() => {
                setRevealedKey(null);
                setCopied(false);
              }}
            >
              {t("done")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Revoke confirmation dialog */}
      <Dialog open={!!revokeTarget} onOpenChange={() => setRevokeTarget(null)}>
        <DialogContent closeLabel={common("close")} className="max-h-[90dvh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{t("keys.revokeTitle")}</DialogTitle>
            <DialogDescription className="break-words">
              {t("keys.revokeConfirm", { name: revokeTarget?.name ?? "" })}
            </DialogDescription>
          </DialogHeader>
          <SettingsErrorAlert error={revokeTarget ? dialogError : null} />
          <DialogFooter>
            <Button variant="outline" onClick={() => setRevokeTarget(null)}>
              {common("cancel")}
            </Button>
            <Button
              variant="destructive"
              onClick={handleRevoke}
              disabled={revoking}
            >
              {revoking && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}
              {t("keys.revokeTitle")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
