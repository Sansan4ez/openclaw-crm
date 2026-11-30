"use client";

import { useState, useEffect } from "react";
import { useTranslations } from "next-intl";
import { SettingsErrorAlert, SettingsLoading, type SettingsError } from "@/components/settings/settings-feedback";
import { requireOk, uiErrorKey } from "@/i18n/ui-request";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import type { ProviderTarget } from "@/services/ai-provider-config";
import { CheckCircle2, Loader2 } from "lucide-react";

type PublicProvider = ProviderTarget & { id: string };

export default function AISettingsPage() {
  const t = useTranslations("settings.ai");
  const work = useTranslations("work");
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<SettingsError | null>(null);
  const [model, setModel] = useState("");
  const [savedModel, setSavedModel] = useState("");
  const [provider, setProvider] = useState<PublicProvider | null>(null);
  const [hasApiKey, setHasApiKey] = useState(false);
  const [enabled, setEnabled] = useState(false);
  const [savedEnabled, setSavedEnabled] = useState(false);
  const [saveError, setSaveError] = useState<SettingsError | null>(null);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testSucceeded, setTestSucceeded] = useState(false);
  const [testError, setTestError] = useState<SettingsError | null>(null);

  useEffect(() => {
    fetch("/api/v1/ai-settings")
      .then(requireOk)
      .then((res) => res.json())
      .then((data) => {
        if (data.data) {
          setModel(data.data.model);
          setSavedModel(data.data.model);
          setProvider(data.data.provider);
          setHasApiKey(data.data.hasApiKey);
          setEnabled(data.data.enabled);
          setSavedEnabled(data.data.enabled);
        }
      })
      .catch((error) => setLoadError(uiErrorKey(error, "loadAI")))
      .finally(() => setLoading(false));
  }, []);

  async function handleSave() {
    if (!provider) return;
    setSaving(true);
    setSaveError(null);
    setTestSucceeded(false);
    setTestError(null);
    try {
      const res = await fetch("/api/v1/ai-settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model, enabled, providerId: provider.id }),
      });
      const data = await (await requireOk(res)).json();
      setModel(data.data.model);
      setSavedModel(data.data.model);
      setHasApiKey(data.data.hasApiKey);
      setEnabled(data.data.enabled);
      setSavedEnabled(data.data.enabled);
    } catch (error) {
      const key = uiErrorKey(error, "saveAI");
      setSaveError(key === "invalid" ? "invalidAI" : key);
    } finally {
      setSaving(false);
    }
  }

  async function handleTest() {
    setTesting(true);
    setTestSucceeded(false);
    setTestError(null);
    try {
      const res = await requireOk(await fetch("/api/v1/ai-settings/test", { method: "POST" }));
      const data = await res.json();
      if (data.data?.success === true) {
        setTestSucceeded(true);
      } else {
        setTestError("testAI");
      }
    } catch (error) {
      const key = uiErrorKey(error, "testAI");
      setTestError(key === "invalid" ? "testNotConfigured" : key);
    } finally {
      setTesting(false);
    }
  }

  return (
    <div className="max-w-xl space-y-8">
      <div>
        <h1 className="text-2xl font-bold">{t("title")}</h1>
        <p className="text-sm text-muted-foreground mt-1">
          {t("description")}
        </p>
      </div>

      <SettingsErrorAlert error={loadError} />
      {loading ? <SettingsLoading /> : !loadError && <div className="space-y-4">
        <div className="space-y-2">
          {!provider && <p role="alert" className="text-sm text-destructive">{t("providerInvalid")}</p>}
          {provider?.kind === "custom" && <p className="break-all text-sm">
            {t("destination", { baseUrl: provider.baseUrl, mode: provider.mode })}
          </p>}
          <p id="ai-disclosure" className="text-sm text-muted-foreground">
            {provider?.kind === "custom" ? t("customDisclosure") : t("disclosure")}
          </p>
          {provider && <p className="text-xs text-muted-foreground">
            {t(hasApiKey ? "keyConfigured" : "keyMissing")}
          </p>}
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={enabled} onChange={(e) => { setEnabled(e.target.checked); setTestSucceeded(false); }}
              disabled={!provider || saving} aria-describedby="ai-disclosure" />
            {t("enable")}
          </label>
        </div>

        <div className="space-y-2">
          <Label htmlFor="model">{t("model")}</Label>
          <Input id="model" value={model} maxLength={160} disabled={!provider || saving}
            onChange={(e) => { setModel(e.target.value); setTestSucceeded(false); }} />
        </div>

        <div className="flex flex-wrap items-center gap-3 pt-2">
          <Button onClick={handleSave} disabled={saving || !provider || !model.trim()}>
            {saving ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : null}
            {work(saving ? "saving" : "save")}
          </Button>
          <Button variant="outline" onClick={handleTest} disabled={testing || saving || !hasApiKey || !enabled || !savedEnabled || model !== savedModel}>
            {testing ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : null}
            {t(testing ? "testing" : "test")}
          </Button>
          {testSucceeded && (
            <span role="status" className="flex items-center gap-1 text-sm text-green-600">
              <CheckCircle2 className="h-4 w-4" />
              {t("connected")}
            </span>
          )}
        </div>
        <SettingsErrorAlert error={testError} />
        <SettingsErrorAlert error={saveError} />
      </div>}
    </div>
  );
}
