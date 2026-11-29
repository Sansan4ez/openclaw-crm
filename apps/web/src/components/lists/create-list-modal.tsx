"use client";

import { useState, useEffect } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useTranslations } from "next-intl";

interface ObjectOption {
  slug: string;
  singularName: string;
  pluralName: string;
}

interface CreateListModalProps {
  open: boolean;
  onClose: () => void;
  onSubmit: (name: string, objectSlug: string) => void;
}

export function CreateListModal({
  open,
  onClose,
  onSubmit,
}: CreateListModalProps) {
  const t = useTranslations("listCreation");
  const common = useTranslations("common");
  const [name, setName] = useState("");
  const [objectSlug, setObjectSlug] = useState("");
  const [objects, setObjects] = useState<ObjectOption[]>([]);

  useEffect(() => {
    if (open) {
      fetch("/api/v1/objects")
        .then((res) => res.json())
        .then((data) => {
          const objs = data.data || [];
          setObjects(objs);
          if (objs.length > 0 && !objectSlug) {
            setObjectSlug(objs[0].slug);
          }
        })
        .catch(() => {});
    }
  }, [open]);

  if (!open) return null;

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim() || !objectSlug) return;
    onSubmit(name.trim(), objectSlug);
    setName("");
    onClose();
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center">
      <div className="fixed inset-0 bg-black/50" onClick={onClose} />
      <div className="relative z-10 w-full max-w-sm rounded-lg border border-border bg-background p-5 shadow-lg">
        <h2 className="text-sm font-semibold mb-4">{t("title")}</h2>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <Label className="text-xs" htmlFor="new-list-name">{t("name")}</Label>
            <Input
              id="new-list-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t("placeholder")}
              className="mt-1"
              autoFocus
            />
          </div>

          <div>
            <Label className="text-xs" htmlFor="new-list-type">{t("objectType")}</Label>
            <select
              id="new-list-type"
              value={objectSlug}
              onChange={(e) => setObjectSlug(e.target.value)}
              className="mt-1 h-9 w-full rounded-md border border-border bg-background px-3 text-sm"
            >
              {objects.map((obj) => (
                <option key={obj.slug} value={obj.slug}>
                  {obj.pluralName}
                </option>
              ))}
            </select>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="ghost" size="sm" onClick={onClose}>
              {common("cancel")}
            </Button>
            <Button type="submit" size="sm" disabled={!name.trim()}>
              {t("submit")}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}
