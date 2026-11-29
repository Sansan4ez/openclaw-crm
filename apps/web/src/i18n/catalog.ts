type Catalog = { [key: string]: string | Catalog };

export function withEnglishFallback(
  english: Catalog,
  translated: Catalog,
  onMissing: (key: string) => void,
): Catalog {
  function merge(source: Catalog, target: Catalog, prefix: string): Catalog {
    return Object.fromEntries(Object.entries(source).map(([key, message]) => {
      const path = prefix + key;
      const value = target[key];
      if (typeof message === "string") {
        if (typeof value === "string" && value.trim()) return [key, value];
        onMissing(path);
        return [key, message];
      }
      return [key, merge(message, typeof value === "object" ? value : {}, `${path}.`)];
    }));
  }
  return merge(english, translated, "");
}
