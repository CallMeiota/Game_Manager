/** Parse `1.2.3` / `1.2.3-beta` into numeric parts for ordering (prerelease ignored for compare). */
export function parseSemver(version: string): [number, number, number] | null {
  const match = String(version || "")
    .trim()
    .replace(/^v/i, "")
    .match(/^(\d+)\.(\d+)\.(\d+)/);
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

/** Returns positive if `a` > `b`, negative if `a` < `b`, 0 if equal or either is invalid. */
export function compareSemver(a: string, b: string): number {
  const left = parseSemver(a);
  const right = parseSemver(b);
  if (!left || !right) return 0;
  for (let i = 0; i < 3; i += 1) {
    if (left[i] !== right[i]) return left[i] - right[i];
  }
  return 0;
}

export function isNewerSemver(candidate: string, current: string): boolean {
  return compareSemver(candidate, current) > 0;
}
