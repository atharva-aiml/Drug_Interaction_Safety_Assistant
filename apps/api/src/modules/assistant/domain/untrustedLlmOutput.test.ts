import { describe, expect, it } from "vitest";
import { cleanStringList } from "./untrustedLlmOutput.js";

describe("cleanStringList", () => {
  it("keeps short strings, trimmed and with whitespace collapsed", () => {
    expect(cleanStringList([" aspirin ", "vitamin\n  b12"])).toEqual(["aspirin", "vitamin b12"]);
  });

  it("drops non-strings, empties and over-long injected text", () => {
    expect(cleanStringList(["warfarin", 42, { evil: true }, ["nested"], "", "x".repeat(101)])).toEqual(["warfarin"]);
  });

  it("returns [] for anything that isn't an array", () => {
    expect(cleanStringList("aspirin")).toEqual([]);
    expect(cleanStringList(undefined)).toEqual([]);
  });

  it("caps the number of entries", () => {
    expect(cleanStringList(Array.from({ length: 50 }, (_, i) => `d${i}`))).toHaveLength(30);
  });
});
