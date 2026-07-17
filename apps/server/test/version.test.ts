import { describe, expect, it } from "vitest";
import { compareSemver, isNewerSemver, parseSemver } from "../src/version.js";

describe("semver helpers", () => {
  it("parses and compares versions", () => {
    expect(parseSemver("0.4.0")).toEqual([0, 4, 0]);
    expect(parseSemver("v1.2.3-beta")).toEqual([1, 2, 3]);
    expect(compareSemver("0.5.0", "0.4.0")).toBeGreaterThan(0);
    expect(compareSemver("0.4.0", "0.5.0")).toBeLessThan(0);
    expect(isNewerSemver("0.5.0", "0.4.0")).toBe(true);
    expect(isNewerSemver("0.4.0", "0.4.0")).toBe(false);
  });
});
