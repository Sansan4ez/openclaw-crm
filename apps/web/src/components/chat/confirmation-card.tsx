"use client";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Check, X, Loader2 } from "lucide-react";

import { useTranslations } from "next-intl";
import { actionLabel } from "./action-label";

interface ConfirmationCardProps {
  toolName: string;
  toolArgs: Record<string, unknown>;
  onApprove: () => void;
  onReject: () => void;
  loading?: boolean;
  resolved?: "approved" | "rejected" | "expired";
}

export function ConfirmationCard({
  toolName,
  toolArgs,
  onApprove,
  onReject,
  loading,
  resolved,
}: ConfirmationCardProps) {
  const t = useTranslations("chat.confirmation");
  const translateAction = useTranslations("chat.actions");
  const label = actionLabel(toolName, translateAction);

  return (
    <Card className="max-w-sm border-amber-200 bg-amber-50/50 dark:border-amber-900 dark:bg-amber-950/20">
      <CardHeader className="pb-2 pt-4 px-4">
        <CardTitle className="text-sm flex flex-wrap items-center gap-2">
          <Badge variant="outline" className="min-w-0 max-w-full whitespace-normal break-words text-xs">
            {label}
          </Badge>
          {resolved === "approved" && (
            <Badge className="bg-green-100 text-green-700 dark:bg-green-900 dark:text-green-300">
              {t("approved")}
            </Badge>
          )}
          {resolved === "rejected" && (
            <Badge variant="secondary" className="bg-red-100 text-red-700 dark:bg-red-900 dark:text-red-300">
              {t("rejected")}
            </Badge>
          )}
          {resolved === "expired" && (
            <Badge variant="secondary">{t("expired")}</Badge>
          )}
        </CardTitle>
      </CardHeader>
      <CardContent className="px-4 pb-2">
        <pre className="text-xs bg-muted rounded-md p-2 overflow-x-auto max-h-40 whitespace-pre-wrap">
          {JSON.stringify(toolArgs, null, 2)}
        </pre>
      </CardContent>
      {!resolved && (
        <CardFooter className="flex-wrap px-4 pb-3 gap-2">
          <Button
            size="sm"
            onClick={onApprove}
            disabled={loading}
            className="gap-1"
          >
            {loading ? (
              <Loader2 className="h-3 w-3 animate-spin" />
            ) : (
              <Check className="h-3 w-3" />
            )}
            {t("approve")}
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={onReject}
            disabled={loading}
            className="gap-1"
          >
            <X className="h-3 w-3" />
            {t("reject")}
          </Button>
        </CardFooter>
      )}
    </Card>
  );
}
