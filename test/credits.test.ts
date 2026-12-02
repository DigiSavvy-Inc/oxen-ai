import { afterEach, describe, expect, it } from "vitest";
import {
  OXEN_BILLING_URL,
  creditBalanceResponse,
  fetchOxenCredits,
  parseCreditsRemaining,
  parseOxenCreditBalance,
} from "../worker/credits";

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
});

describe("parseCreditsRemaining", () => {
  it("reads remaining, balance, and nested credits", () => {
    expect(parseCreditsRemaining({ remaining: 12.5 })).toBe(12.5);
    expect(parseCreditsRemaining({ balance: "8" })).toBe(8);
    expect(parseCreditsRemaining({ data: { credits: { remaining: 3 } } })).toBe(3);
    expect(parseCreditsRemaining({ user: { credit_balance: 0 } })).toBe(0);
    expect(parseCreditsRemaining({ available_credits: "19.5" })).toBe(19.5);
    expect(parseCreditsRemaining({ remaining_cents: 1250 })).toBe(12.5);
  });

  it("returns null when no credit field is present", () => {
    expect(parseCreditsRemaining({ user: { username: "ME" } })).toBeNull();
    expect(parseCreditsRemaining(null)).toBeNull();
  });
});

describe("parseOxenCreditBalance", () => {
  it("adds unrestricted and restricted credits from namespace_credit", () => {
    expect(
      parseOxenCreditBalance({
        namespace_credit: {
          unrestricted_credits: "11.76",
          restricted_credits: "0.00",
          available_credits: "11.76",
        },
      }),
    ).toBe(11.76);
    expect(
      parseOxenCreditBalance({
        namespace_credit: { unrestricted_credits: 10, restricted_credits: 1.5 },
      }),
    ).toBe(11.5);
  });

  it("treats an explicit zero as a balance", () => {
    expect(
      parseOxenCreditBalance({
        namespace_credit: {
          unrestricted_credits: "0",
          restricted_credits: "0",
          available_credits: "0",
        },
      }),
    ).toBe(0);
    expect(parseOxenCreditBalance({ namespace_credit: { available_credits: 0 } })).toBe(0);
  });

  it("uses available_credits when the split fields are absent", () => {
    expect(parseOxenCreditBalance({ namespace_credit: { available_credits: "4.50" } })).toBe(4.5);
    expect(parseOxenCreditBalance({ available_credits: 9 })).toBe(9);
  });

  it("returns null when Oxen sends no credit number", () => {
    expect(parseOxenCreditBalance({ namespace_credit: {} })).toBeNull();
    expect(parseOxenCreditBalance({ user: { username: "ME" } })).toBeNull();
    expect(parseOxenCreditBalance(null)).toBeNull();
  });
});

describe("fetchOxenCredits", () => {
  it("reads the dollar total from Oxen /api/user/credits", async () => {
    globalThis.fetch = async (input, init) => {
      expect(String(input)).toBe("https://hub.oxen.ai/api/user/credits");
      const headers = new Headers(init?.headers);
      expect(headers.get("Authorization")).toBe("Bearer test-key");
      return new Response(
        JSON.stringify({
          namespace_credit: {
            unrestricted_credits: "11.76",
            restricted_credits: "0",
            available_credits: "11.76",
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    };
    await expect(fetchOxenCredits("test-key")).resolves.toBe(11.76);
  });

  it("returns null when the credits payload has no number", async () => {
    globalThis.fetch = async () =>
      new Response(JSON.stringify({ namespace_credit: { username: "ME" } }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    await expect(fetchOxenCredits("test-key")).resolves.toBeNull();
  });
});

describe("creditBalanceResponse", () => {
  it("always includes the Oxen billing URL", () => {
    expect(creditBalanceResponse(null)).toEqual({
      remaining: null,
      currency: "USD",
      billingUrl: OXEN_BILLING_URL,
    });
    expect(OXEN_BILLING_URL).toBe("https://www.oxen.ai/digisavvy/settings/billing");
  });
});
