import fs from "node:fs";
import path from "node:path";

function stripIgnoredKeys(
  value: unknown,
  ignoredKeys: string[],
): unknown {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return value;
  }
  const clone: Record<string, unknown> = {
    ...(value as Record<string, unknown>),
  };
  for (const key of ignoredKeys) {
    delete clone[key];
  }
  return clone;
}

/**
 * Compares canonical JSON payload against the existing file on disk (ignoring volatile
 * metadata timestamps such as `generatedAt`). Skips writing if identical so scheduled
 * sync workflows never create empty diffs.
 */
export function writeJsonIfChanged(
  filePath: string,
  data: Record<string, unknown> | unknown[],
  ignoredKeys: string[] = ["generatedAt"],
): boolean {
  const nextComparable = JSON.stringify(stripIgnoredKeys(data, ignoredKeys));

  if (fs.existsSync(filePath)) {
    try {
      const existingRaw = fs.readFileSync(filePath, "utf8");
      const existingParsed = JSON.parse(existingRaw) as unknown;
      const existingComparable = JSON.stringify(
        stripIgnoredKeys(existingParsed, ignoredKeys),
      );
      if (existingComparable === nextComparable) {
        return false;
      }
    } catch {
      // Malformed existing file -> overwrite cleanly
    }
  }

  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(data));
  return true;
}
