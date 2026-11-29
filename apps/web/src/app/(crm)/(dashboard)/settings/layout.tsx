"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";
import { Settings, Users, Box, KeyRound, Bot, Puzzle } from "lucide-react";

const settingsNav = [
  { href: "/settings", label: "general.nav", icon: Settings, exact: true },
  { href: "/settings/members", label: "members.title", icon: Users, exact: false },
  { href: "/settings/objects", label: "objects.title", icon: Box, exact: false },
  { href: "/settings/api-keys", label: "keys.title", icon: KeyRound, exact: false },
  { href: "/settings/ai", label: "ai.title", icon: Bot, exact: false },
  { href: "/settings/openclaw", label: "openclaw.nav", icon: Puzzle, exact: false },
] as const;

export default function SettingsLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const t = useTranslations("settings");
  const nav = useTranslations("nav");

  return (
    <div className="flex min-h-full flex-col lg:h-full lg:flex-row">
      <nav aria-label={nav("settings")} className="border-b border-border p-4 lg:w-52 lg:shrink-0 lg:border-b-0 lg:border-r">
        <h2 className="mb-2 text-lg font-semibold lg:mb-4">{nav("settings")}</h2>
        <div className="flex flex-wrap gap-1 lg:flex-col">
          {settingsNav.map((item) => {
            const active = item.exact
              ? pathname === item.href
              : pathname.startsWith(item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "flex items-center gap-2 rounded-md px-3 py-2 text-sm transition-colors",
                  active
                    ? "bg-accent text-accent-foreground"
                    : "text-muted-foreground hover:bg-accent hover:text-accent-foreground"
                )}
              >
                <item.icon className="h-4 w-4 shrink-0" />
                {t(item.label)}
              </Link>
            );
          })}
        </div>
      </nav>

      <div className="min-w-0 flex-1 p-4 sm:p-6 lg:overflow-y-auto">{children}</div>
    </div>
  );
}
