import { parse, TYPE, type MessageFormatElement } from "@formatjs/icu-messageformat-parser";

type Entry = { arguments: string; plurals: { selectors: string[]; ordinal: boolean }[] };

function inspectCatalog(catalog: unknown, locale: string, errors: string[]) {
  const entries = new Map<string, Entry>();
  function visit(value: unknown, path: string) {
    if (typeof value === "object" && value && !Array.isArray(value)) {
      const children = Object.entries(value);
      if (!children.length) errors.push(`${locale}:${path}: empty namespace`);
      for (const [key, child] of children) visit(child, path ? `${path}.${key}` : key);
      return;
    }
    if (typeof value !== "string" || !value.trim()) {
      errors.push(`${locale}:${path}: expected a non-empty ICU message`);
      return;
    }
    const argumentsUsed = new Set<string>();
    const plurals: Entry["plurals"] = [];
    function inspect(elements: MessageFormatElement[]) {
      for (const element of elements) {
        if (element.type === TYPE.literal || element.type === TYPE.pound) continue;
        argumentsUsed.add(`${element.type}:${element.value}`);
        if (element.type === TYPE.tag) inspect(element.children);
        if (element.type === TYPE.select || element.type === TYPE.plural) {
          const selectors = Object.keys(element.options);
          if (element.type === TYPE.plural) {
            plurals.push({ selectors, ordinal: element.pluralType === "ordinal" });
            argumentsUsed.add(`plural:${element.value}:${element.pluralType}:${element.offset}:${selectors.filter((key) => key.startsWith("=")).sort().join(",")}`);
          } else {
            argumentsUsed.add(`select:${element.value}:${selectors.sort().join(",")}`);
          }
          for (const option of Object.values(element.options)) inspect(option.value);
        }
      }
    }
    try {
      inspect(parse(value, { requiresOtherClause: true }));
      entries.set(path, { arguments: [...argumentsUsed].sort().join("\n"), plurals });
    } catch (error) {
      errors.push(`${locale}:${path}: invalid ICU (${error instanceof Error ? error.message : "parse failed"})`);
    }
  }
  visit(catalog, "");
  for (const [key, entry] of entries) {
    for (const { selectors, ordinal } of entry.plurals) {
      const rules = new Intl.PluralRules(locale, { type: ordinal ? "ordinal" : "cardinal" });
      for (const category of rules.resolvedOptions().pluralCategories) {
        if (!selectors.includes(category)) errors.push(`${locale}:${key}: missing plural category '${category}'`);
      }
    }
  }
  return entries;
}

export function validateCatalogs(english: unknown, translated: unknown, locale: string): string[] {
  const errors: string[] = [];
  const source = inspectCatalog(english, "en", errors);
  const target = inspectCatalog(translated, locale, errors);
  for (const [key, entry] of source) {
    const translation = target.get(key);
    if (!translation) errors.push(`${locale}:${key}: missing or invalid key`);
    else if (entry.arguments !== translation.arguments) errors.push(`${locale}:${key}: ICU arguments differ from en`);
  }
  for (const key of target.keys()) {
    if (!source.has(key)) errors.push(`${locale}:${key}: extra key`);
  }
  return errors;
}
