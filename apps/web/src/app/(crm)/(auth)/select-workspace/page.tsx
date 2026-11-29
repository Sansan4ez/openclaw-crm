"use client";

import { useState, useEffect, Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Loader2, Plus, Building2 } from "lucide-react";
import { useTranslations } from "next-intl";

interface Workspace {
  id: string;
  name: string;
  slug: string;
  role: string;
}

function SelectWorkspaceForm() {
  const t = useTranslations("workspace");
  const roleLabel = (role: string) => role === "owner" || role === "admin" || role === "member" ? t(`roles.${role}`) : role;
  const router = useRouter();
  const searchParams = useSearchParams();
  const wantCreate = searchParams.get("create") === "true";

  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [loading, setLoading] = useState(true);
  const [showCreate, setShowCreate] = useState(wantCreate);
  const [newName, setNewName] = useState("");
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<"loadFailed" | "selectFailed" | "createFailed" | "nameInvalid" | null>(null);

  useEffect(() => {
    fetch("/api/v1/workspaces")
      .then((res) => {
        if (!res.ok) throw new Error("Workspace request failed");
        return res.json();
      })
      .then((data) => {
        const list = data.data || [];
        setWorkspaces(list);

        // Only auto-select if user didn't explicitly ask to create
        if (!wantCreate) {
          if (list.length === 1) {
            selectWorkspace(list[0].id);
          }
          if (list.length === 0) {
            setShowCreate(true);
          }
        }
      })
      .catch(() => setError("loadFailed"))
      .finally(() => setLoading(false));
  }, []);

  async function selectWorkspace(workspaceId: string) {
    setError(null);
    try {
      const res = await fetch("/api/v1/workspaces/switch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ workspaceId }),
      });
      if (res.ok) router.push("/home");
      else setError("selectFailed");
    } catch {
      setError("selectFailed");
    }
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setCreating(true);

    try {
      const res = await fetch("/api/v1/workspaces", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: newName }),
      });

      if (res.ok) {
        router.push("/home");
      } else {
        const data = await res.json().catch(() => null);
        setError(data?.error?.code === "BAD_REQUEST" ? "nameInvalid" : "createFailed");
      }
    } catch {
      setError("createFailed");
    } finally {
      setCreating(false);
    }
  }

  if (loading) {
    return (
      <div role="status" className="flex items-center justify-center py-12">
        <span className="sr-only">{t("loading")}</span>
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  const screen = showCreate ? "create" : "select";

  return (
    <Card>
      <CardHeader className="text-center">
        <CardTitle className="text-2xl">{t(`${screen}.title`)}</CardTitle>
        <CardDescription>{t(`${screen}.description`)}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {error && <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">{t(error)}</p>}
        {error === "loadFailed" && <Button variant="outline" onClick={() => window.location.reload()}>{t("retry")}</Button>}
        {/* Workspace list */}
        {workspaces.length > 0 && !showCreate && (
          <div className="space-y-2">
            {workspaces.map((ws) => (
              <button
                key={ws.id}
                onClick={() => selectWorkspace(ws.id)}
                className="flex w-full items-center gap-3 rounded-lg border border-border p-3 text-left transition-colors hover:bg-muted"
              >
                <div className="flex h-9 w-9 items-center justify-center rounded-md bg-primary/10 text-primary">
                  <Building2 className="h-4 w-4" />
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium truncate">{ws.name}</p>
                  <p className="text-xs text-muted-foreground">{roleLabel(ws.role)}</p>
                </div>
              </button>
            ))}

            <Button
              variant="outline"
              className="w-full mt-2"
              onClick={() => setShowCreate(true)}
            >
              <Plus className="mr-2 h-4 w-4" />
              {t("new")}
            </Button>
          </div>
        )}

        {/* Create workspace form */}
        {showCreate && (
          <form onSubmit={handleCreate} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="workspace-name">{t("name")}</Label>
              <Input
                id="workspace-name"
                type="text"
                placeholder={t("namePlaceholder")}
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                required
                autoFocus
              />
            </div>
            <div className="flex gap-2">
              {workspaces.length > 0 && (
                <Button
                  type="button"
                  variant="outline"
                  className="flex-1"
                  onClick={() => setShowCreate(false)}
                >
                  {t("back")}
                </Button>
              )}
              <Button
                type="submit"
                className="flex-1"
                disabled={creating || !newName.trim()}
              >
                {creating ? (
                  <>
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    {t("creating")}
                  </>
                ) : t("submit")}
              </Button>
            </div>
          </form>
        )}
      </CardContent>
    </Card>
  );
}

export default function SelectWorkspacePage() {
  return (
    <Suspense>
      <SelectWorkspaceForm />
    </Suspense>
  );
}
