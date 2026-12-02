const MAX_EXTRACTED_ITEMS = 30;
const MAX_EXTRACTED_LENGTH = 100;

/**
 * Prompt-injection guard on the extraction model's JSON (OWASP LLM01): only
 * short strings survive, so an injected essay, nested object or flood of
 * entries can't flow on into the catalog lookup or the next prompt.
 */
export function cleanStringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((v): v is string => typeof v === "string")
    .map((v) => v.trim().replace(/\s+/g, " "))
    .filter((v) => v.length > 0 && v.length <= MAX_EXTRACTED_LENGTH)
    .slice(0, MAX_EXTRACTED_ITEMS);
}
