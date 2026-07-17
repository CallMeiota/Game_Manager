/** Drop Explorer-style `ArchiveName.zip\...` prefixes from Admin launch paths. */
export function stripArchiveNameFromExecutablePath(value: string): string {
  let normalized = value.replace(/\\/g, "/").replace(/^\/+/, "").trim();
  normalized = normalized.replace(/^[a-zA-Z]:\//, "");
  const parts = normalized.split("/").filter(Boolean);
  while (parts.length > 1 && /\.(zip|7z|rar)$/i.test(parts[0])) {
    parts.shift();
  }
  return parts.join("/");
}
