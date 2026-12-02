import { describe, expect, it } from "vitest";
import { deriveDeviceKey, DEVICE_TOKEN_TTL_MS, isValidDeviceToken, issueDeviceToken } from "./deviceToken.js";

const key = deriveDeviceKey("test-secret-that-is-long-enough-1234567890");
const otherKey = deriveDeviceKey("a-different-secret-that-is-long-enough-12345");
const now = new Date("2026-12-01T12:00:00Z");

describe("device token", () => {
  it("is valid for the account it was issued to", () => {
    expect(isValidDeviceToken(key, issueDeviceToken(key, "alice", now), "alice", now)).toBe(true);
  });

  it("is rejected for a different account", () => {
    expect(isValidDeviceToken(key, issueDeviceToken(key, "alice", now), "bob", now)).toBe(false);
  });

  it("is rejected when tampered with or signed with another key", () => {
    const token = issueDeviceToken(key, "alice", now);
    const [v, , sig] = token.split(".");
    const forgedPayload = Buffer.from(JSON.stringify({ u: "bob", iat: now.getTime() })).toString("base64url");
    expect(isValidDeviceToken(key, `${v}.${forgedPayload}.${sig}`, "bob", now)).toBe(false);
    expect(isValidDeviceToken(key, issueDeviceToken(otherKey, "alice", now), "alice", now)).toBe(false);
  });

  it("expires", () => {
    const token = issueDeviceToken(key, "alice", now);
    expect(isValidDeviceToken(key, token, "alice", new Date(now.getTime() + DEVICE_TOKEN_TTL_MS + 1))).toBe(false);
  });

  it("rejects garbage", () => {
    for (const bad of [undefined, "", "v1", "v1.x.y", "v2.a.b", "not.a.token.at.all"]) {
      expect(isValidDeviceToken(key, bad, "alice", now)).toBe(false);
    }
  });
});
