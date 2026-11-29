"use client";

import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";
import { MessageSquare, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";

interface Conversation {
  id: string;
  title: string;
  updatedAt: string;
}

interface ConversationListProps {
  conversations: Conversation[];
  activeId: string | null;
  onSelect: (id: string) => void;
  onNew: () => void;
  onDelete: (id: string) => void;
}

export function ConversationList({
  conversations,
  activeId,
  onSelect,
  onNew,
  onDelete,
}: ConversationListProps) {
  const t = useTranslations("chat");
  return (
    <div className="flex h-full flex-col">
      <div className="p-3 border-b border-border">
        <Button
          onClick={onNew}
          variant="outline"
          className="h-auto w-full justify-start gap-2 whitespace-normal text-left"
          size="sm"
        >
          <Plus className="h-4 w-4" />
          {t("newChat")}
        </Button>
      </div>

      <div className="flex-1 overflow-y-auto p-2 space-y-0.5">
        {conversations.length === 0 && (
          <p className="px-3 py-8 text-center text-sm text-muted-foreground">
            {t("emptyConversations")}
          </p>
        )}
        {conversations.map((conv) => (
          <div
            key={conv.id}
            className={cn(
              "group flex items-center gap-1 rounded-md px-1 text-sm transition-colors sm:px-2",
              activeId === conv.id
                ? "bg-accent text-accent-foreground"
                : "text-muted-foreground hover:bg-accent hover:text-accent-foreground"
            )}
          >
            <button
              type="button"
              aria-current={activeId === conv.id ? "true" : undefined}
              onClick={() => onSelect(conv.id)}
              className="flex min-w-0 flex-1 items-center gap-1 py-2 text-left sm:gap-2"
            >
              <MessageSquare className="hidden h-4 w-4 shrink-0 sm:block" />
              <span className="truncate">{conv.title}</span>
            </button>
            <button
              type="button"
              aria-label={t("deleteChat", { title: conv.title })}
              onClick={() => onDelete(conv.id)}
              className="shrink-0 p-1 text-muted-foreground transition-opacity hover:text-destructive sm:opacity-0 sm:group-hover:opacity-100 sm:focus-visible:opacity-100"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
