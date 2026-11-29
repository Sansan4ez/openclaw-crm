"use client";

import { useState, useEffect } from "react";
import { Button } from "@/components/ui/button";
import { Loader2, UserPlus, Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { SettingsErrorAlert, SettingsLoading, useSettingsDate, type SettingsError } from "@/components/settings/settings-feedback";
import { requireOk, uiErrorKey } from "@/i18n/ui-request";

interface Member {
  id: string;
  userId: string;
  role: string;
  createdAt: string;
  userName: string;
  userEmail: string;
  userImage: string | null;
}

export default function MembersPage() {
  const t = useTranslations("settings");
  const roles = useTranslations("workspace.roles");
  const date = useSettingsDate();
  const [members, setMembers] = useState<Member[]>([]);
  const [loading, setLoading] = useState(true);
  const [email, setEmail] = useState("");
  const [addRole, setAddRole] = useState<"admin" | "member">("member");
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<SettingsError | null>(null);
  const [loadError, setLoadError] = useState<SettingsError | null>(null);

  async function fetchMembers() {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await requireOk(await fetch("/api/v1/workspace-members"));
      const data = await res.json();
      setMembers(data.data ?? []);
    } catch (error) {
      setLoadError(uiErrorKey(error, "loadMembers"));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    fetchMembers();
  }, []);

  async function handleAdd(e: React.FormEvent) {
    e.preventDefault();
    if (!email.trim()) return;
    setAdding(true);
    setError(null);
    try {
      const res = await fetch("/api/v1/workspace-members", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.trim(), role: addRole }),
      });
      await requireOk(res);
      setEmail("");
      fetchMembers();
    } catch (error) {
      setError(uiErrorKey(error, "addMember"));
    } finally {
      setAdding(false);
    }
  }

  async function handleRoleChange(memberId: string, role: "admin" | "member") {
    setError(null);
    try {
      await requireOk(await fetch(`/api/v1/workspace-members/${memberId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ role }),
      }));
      setMembers((prev) =>
        prev.map((m) => (m.id === memberId ? { ...m, role } : m))
      );
    } catch (error) {
      setError(uiErrorKey(error, "changeRole"));
    }
  }

  async function handleRemove(member: Member) {
    setError(null);
    try {
      await requireOk(await fetch(`/api/v1/workspace-members/${member.id}`, { method: "DELETE" }));
      setMembers((prev) => prev.filter((m) => m.id !== member.id));
    } catch (error) {
      setError(uiErrorKey(error, "removeMember"));
    }
  }

  return (
    <div className="max-w-2xl">
      <h1 className="text-xl font-semibold mb-6">{t("members.title")}</h1>

      {/* Add member form */}
      <form onSubmit={handleAdd} className="mb-6 flex flex-wrap items-end gap-3">
        <div className="min-w-40 flex-1 space-y-1">
          <label htmlFor="member-email" className="text-sm font-medium">{t("members.email")}</label>
          <input
            id="member-email"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="user@example.com"
            className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-ring"
          />
        </div>
        <select
          aria-label={t("members.role")}
          value={addRole}
          onChange={(e) => setAddRole(e.target.value as "admin" | "member")}
          className="rounded-md border border-input bg-background px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-ring"
        >
          <option value="member">{roles("member")}</option>
          <option value="admin">{roles("admin")}</option>
        </select>
        <Button type="submit" disabled={adding || !email.trim()}>
          {adding ? (
            <Loader2 className="mr-1 h-4 w-4 animate-spin" />
          ) : (
            <UserPlus className="mr-1 h-4 w-4" />
          )}
          {t("add")}
        </Button>
      </form>

      <SettingsErrorAlert error={error} onDismiss={() => setError(null)} />
      <SettingsErrorAlert error={loadError} />

      {loading ? <SettingsLoading /> : !loadError && (
        <div className="border rounded-lg overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b bg-muted/50">
                <th className="px-4 py-3 text-left font-medium">{t("members.user")}</th>
                <th className="px-4 py-3 text-left font-medium">{t("members.role")}</th>
                <th className="px-4 py-3 text-left font-medium">{t("members.joined")}</th>
                <th className="px-4 py-3 text-right font-medium">{t("actions")}</th>
              </tr>
            </thead>
            <tbody>
              {members.map((member) => (
                <tr key={member.id} className="border-b last:border-0">
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-3">
                      <div className="flex h-8 w-8 items-center justify-center rounded-full bg-primary/10 text-xs font-medium text-primary">
                        {member.userName?.charAt(0)?.toUpperCase() ?? "?"}
                      </div>
                      <div>
                        <p className="font-medium">{member.userName}</p>
                        <p className="text-xs text-muted-foreground">
                          {member.userEmail}
                        </p>
                      </div>
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    <select
                      aria-label={t("members.roleFor", { name: member.userName })}
                      value={member.role}
                      onChange={(e) =>
                        handleRoleChange(
                          member.id,
                          e.target.value as "admin" | "member"
                        )
                      }
                      className="rounded border border-input bg-background px-2 py-1 text-xs outline-none focus:ring-1 focus:ring-ring"
                    >
                      {member.role !== "admin" && member.role !== "member" && (
                        <option value={member.role} disabled>{member.role === "owner" ? roles("owner") : member.role}</option>
                      )}
                      <option value="admin">{roles("admin")}</option>
                      <option value="member">{roles("member")}</option>
                    </select>
                  </td>
                  <td className="px-4 py-3 text-muted-foreground">
                    {date(member.createdAt)}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={t("members.remove", { name: member.userName })}
                      onClick={() => handleRemove(member)}
                      className="h-8 w-8 text-muted-foreground hover:text-destructive"
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {members.length === 0 && (
            <div className="px-4 py-8 text-center text-sm text-muted-foreground">
              {t("members.empty")}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
