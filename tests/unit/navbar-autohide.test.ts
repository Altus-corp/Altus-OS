import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  DEFAULT_NAVBAR_AUTOHIDE_SECONDS,
  getNavbarAutoHideDelayMs,
} from "@/lib/layout/navbar-autohide";

describe("navbar autohide delay configuration", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    delete process.env.NEXT_PUBLIC_NAVBAR_AUTOHIDE_SECONDS;
    delete process.env.NEXT_PUBLIC_NAVBAR_TIMEOUT_SECONDS;
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it("defaults to 5000ms (5s) when env variables are not set", () => {
    expect(DEFAULT_NAVBAR_AUTOHIDE_SECONDS).toBe(5);
    expect(getNavbarAutoHideDelayMs()).toBe(5000);
  });

  it("reads configured seconds from NEXT_PUBLIC_NAVBAR_AUTOHIDE_SECONDS", () => {
    process.env.NEXT_PUBLIC_NAVBAR_AUTOHIDE_SECONDS = "8";
    expect(getNavbarAutoHideDelayMs()).toBe(8000);
  });

  it("supports decimal seconds (e.g. 2.5s)", () => {
    process.env.NEXT_PUBLIC_NAVBAR_AUTOHIDE_SECONDS = "2.5";
    expect(getNavbarAutoHideDelayMs()).toBe(2500);
  });

  it("supports setting to 0 to disable auto-hide", () => {
    process.env.NEXT_PUBLIC_NAVBAR_AUTOHIDE_SECONDS = "0";
    expect(getNavbarAutoHideDelayMs()).toBe(0);
  });

  it("falls back to NEXT_PUBLIC_NAVBAR_TIMEOUT_SECONDS alias if primary is not set", () => {
    process.env.NEXT_PUBLIC_NAVBAR_TIMEOUT_SECONDS = "12";
    expect(getNavbarAutoHideDelayMs()).toBe(12000);
  });

  it("falls back to 5000ms default when env variable is non-numeric or empty", () => {
    process.env.NEXT_PUBLIC_NAVBAR_AUTOHIDE_SECONDS = "invalid-number";
    expect(getNavbarAutoHideDelayMs()).toBe(5000);

    process.env.NEXT_PUBLIC_NAVBAR_AUTOHIDE_SECONDS = "   ";
    expect(getNavbarAutoHideDelayMs()).toBe(5000);
  });
});
