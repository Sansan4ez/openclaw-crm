"use client";

import { useState, useEffect } from "react";
import { useTranslations } from "next-intl";
import { SettingsErrorAlert, SettingsLoading, useSettingsDate, type SettingsError } from "@/components/settings/settings-feedback";
import { requireOk, uiErrorKey } from "@/i18n/ui-request";
import { Button } from "@/components/ui/button";
import { Loader2 } from "lucide-react";

interface Workspace {
  id: string;
  name: string;
  slug: string;
  createdAt: string;
}

export default function SettingsPage() {
  const t = useTranslations("settings");
  const work = useTranslations("work");
  const workspaceText = useTranslations("workspace");
  const date = useSettingsDate();
  const [error, setError] = useState<SettingsError | null>(null);
  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const [name, setName] = useState("");
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    fetch("/api/v1/workspace")
      .then(requireOk)
      .then((res) => res.json())
      .then((data) => {
        setWorkspace(data.data);
        setName(data.data.name);
      })
      .catch((error) => setError(uiErrorKey(error, "loadWorkspace")));
  }, []);

  async function handleSave() {
    setSaving(true);
    setSaved(false);
    setError(null);
    try {
      const res = await fetch("/api/v1/workspace", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name }),
      });
      const data = await (await requireOk(res)).json();
      setWorkspace(data.data);
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    } catch (error) {
      setError(uiErrorKey(error, "saveWorkspace"));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="max-w-xl">
      <h1 className="text-xl font-semibold mb-6">{t("general.title")}</h1>
      <SettingsErrorAlert error={error} />
      {!workspace && !error && <SettingsLoading />}

      {workspace && <div className="space-y-6">
        {/* Workspace Name */}
        <div className="space-y-2">
          <label htmlFor="workspace-name" className="text-sm font-medium">{workspaceText("name")}</label>
          <input
            id="workspace-name"
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-ring"
          />
        </div>

        {/* Workspace Slug (read-only) */}
        <div className="space-y-2">
          <label htmlFor="workspace-slug" className="text-sm font-medium">{t("general.slug")}</label>
          <input
            id="workspace-slug"
            type="text"
            value={workspace.slug}
            disabled
            className="w-full rounded-md border border-input bg-muted px-3 py-2 text-sm text-muted-foreground"
          />
          <p className="text-xs text-muted-foreground">
            {t("general.slugHint")}
          </p>
        </div>

        {/* Workspace ID */}
        <div className="space-y-2">
          <label htmlFor="workspace-id" className="text-sm font-medium">{t("general.id")}</label>
          <input
            id="workspace-id"
            type="text"
            value={workspace.id}
            disabled
            className="w-full rounded-md border border-input bg-muted px-3 py-2 text-sm text-muted-foreground font-mono text-xs"
          />
        </div>

        {/* Created */}
        <div className="space-y-2">
          <p className="text-sm font-medium">{t("created")}</p>
          <p className="text-sm text-muted-foreground">
            {date(workspace.createdAt, true)}
          </p>
        </div>

        {/* Save */}
        <div className="flex items-center gap-3">
          <Button
            onClick={handleSave}
            disabled={saving || name === workspace.name}
          >
            {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            {work("save")}
          </Button>
          {saved && (
            <span role="status" className="text-sm text-green-500">{t("saved")}</span>
          )}
        </div>
      </div>}
    </div>
  );
}
