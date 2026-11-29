"use client";

import { useState, useEffect } from "react";
import { useTranslations } from "next-intl";
import { useDashboardFormats } from "@/i18n/dashboard-formats";
import { requireOk, uiErrorKey } from "@/i18n/ui-request";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Bell, CheckCheck, Loader2, ExternalLink } from "lucide-react";

interface Notification {
  id: string;
  title: string;
  body: string | null;
  url: string | null;
  isRead: boolean;
  createdAt: string;
}

export default function NotificationsPage() {
  const t = useTranslations();
  const { relative } = useDashboardFormats();
  const [error, setError] = useState<ReturnType<typeof uiErrorKey<"loadNotifications" | "markRead" | "markAllRead">> | null>(null);
  const [pending, setPending] = useState(false);
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [loading, setLoading] = useState(true);

  async function fetchNotifications() {
    setLoading(true);
    setError(null);
    try {
      const res = await requireOk(await fetch("/api/v1/notifications?limit=50"));
      const data = await res.json();
      setNotifications(data.data?.notifications ?? []);
      setUnreadCount(data.data?.unreadCount ?? 0);
    } catch (error) {
      setError(uiErrorKey(error, "loadNotifications"));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    fetchNotifications();
  }, []);

  async function markRead(id?: string) {
    setPending(true);
    setError(null);
    try {
      await requireOk(await (id
        ? fetch(`/api/v1/notifications/${id}`, { method: "PATCH" })
        : fetch("/api/v1/notifications/mark-all-read", { method: "POST" })));
      setNotifications((prev) =>
        prev.map((n) => (!id || n.id === id ? { ...n, isRead: true } : n))
      );
      setUnreadCount((prev) => id ? Math.max(0, prev - 1) : 0);
    } catch (error) {
      setError(uiErrorKey(error, id ? "markRead" : "markAllRead"));
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="p-6 max-w-2xl mx-auto">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-6">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-semibold">{t("nav.notifications")}</h1>
          {unreadCount > 0 && (
            <span className="rounded-full bg-primary/20 px-2 py-0.5 text-xs font-medium text-primary">
              {t("notifications.unreadCount", { count: unreadCount })}
            </span>
          )}
        </div>
        {unreadCount > 0 && (
          <Button variant="ghost" size="sm" onClick={() => markRead()} disabled={pending}>
            <CheckCheck className="mr-1 h-4 w-4" />
            {t("notifications.markAll")}
          </Button>
        )}
      </div>

      {error && <p role="alert" className="mb-4 text-sm text-destructive">{t(`work.errors.${error}`)}</p>}
      {loading ? (
        <div role="status" className="flex items-center justify-center py-12">
          <span className="sr-only">{t("common.loading")}</span>
          <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
        </div>
      ) : notifications.length === 0 && error ? (
        <Button variant="outline" onClick={fetchNotifications}>{t("common.retry")}</Button>
      ) : notifications.length === 0 ? (
        <div className="text-center py-12 text-muted-foreground">
          <Bell className="h-12 w-12 mx-auto mb-3 opacity-30" />
          <p className="text-lg">{t("notifications.empty")}</p>
          <p className="text-sm mt-1">{t("notifications.emptyHint")}</p>
        </div>
      ) : (
        <div className="space-y-1">
          {notifications.map((notif) => (
            <div
              key={notif.id}
              className={`flex items-start gap-3 rounded-lg px-4 py-3 transition-colors ${
                notif.isRead
                  ? "opacity-60"
                  : "bg-accent/30"
              }`}
            >
              {/* Unread indicator */}
              <div className="mt-1.5 shrink-0">
                {!notif.isRead ? (
                  <div className="h-2 w-2 rounded-full bg-primary" />
                ) : (
                  <div className="h-2 w-2" />
                )}
              </div>

              {/* Content */}
              <div className="flex-1 min-w-0">
                {/* Existing events have no supported structured template. */}
                <p className="text-sm font-medium">{notif.title}</p>
                {notif.body && (
                  <p className="text-xs text-muted-foreground mt-0.5 truncate">
                    {notif.body}
                  </p>
                )}
                <p className="text-[11px] text-muted-foreground mt-1">
                  <time dateTime={notif.createdAt}>{relative(notif.createdAt)}</time>
                  <span className="sr-only"> · {t(notif.isRead ? "notifications.read" : "notifications.unread")}</span>
                </p>
              </div>

              {/* Actions */}
              <div className="flex items-center gap-1 shrink-0">
                {notif.url && (
                  <Button asChild variant="ghost" size="icon" className="h-7 w-7">
                    <Link href={notif.url} aria-label={t("notifications.open")} title={t("notifications.open")}>
                      <ExternalLink className="h-3.5 w-3.5" />
                    </Link>
                  </Button>
                )}
                {!notif.isRead && (
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-7 w-7"
                    aria-label={t("notifications.markRead")}
                    title={t("notifications.markRead")}
                    disabled={pending}
                    onClick={() => markRead(notif.id)}
                  >
                    <CheckCheck className="h-3.5 w-3.5" />
                  </Button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
