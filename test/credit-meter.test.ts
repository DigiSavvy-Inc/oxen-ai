import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CreditMeter } from "../src/components/CreditMeter";
import { creditMeterLabel } from "../src/lib/credit-meter";

function balance(remaining: number | null) {
  return {
    remaining,
    currency: "USD",
    billingUrl: "https://www.oxen.ai/digisavvy/settings/billing",
  };
}

describe("creditMeterLabel", () => {
  it("shows the live dollar amount on Buy Credits", () => {
    expect(creditMeterLabel(balance(12.34))).toBe("Buy Credits · $12.34");
    expect(creditMeterLabel(balance(12.3))).toBe("Buy Credits · $12.30");
  });

  it("stays Buy Credits when the amount is missing", () => {
    expect(creditMeterLabel(null)).toBe("Buy Credits");
    expect(creditMeterLabel(balance(null))).toBe("Buy Credits");
    expect(creditMeterLabel(balance(null), "VideoRouter")).toBe("Buy Credits");
  });

  it("shows zero instead of treating it as missing", () => {
    expect(creditMeterLabel(balance(0))).toBe("Buy Credits · $0.00");
  });

  it("names another provider beside its own balance", () => {
    // The control always says Buy Credits; the provider goes next to its balance.
    expect(creditMeterLabel(balance(14.52), "VideoRouter")).toBe("Buy Credits · VideoRouter $14.52");
  });
});

describe("CreditMeter", () => {
  it("puts the amount on the link and keeps the billing URL", () => {
    const html = renderToStaticMarkup(createElement(CreditMeter, { credits: balance(12.34) }));
    expect(html).toContain('aria-label="Buy Credits · $12.34"');
    expect(html).toContain("Buy Credits");
    expect(html).toContain("$12.34");
    expect(html).toContain('href="https://www.oxen.ai/digisavvy/settings/billing"');
  });

  it("does not invent an amount when the balance is null", () => {
    const html = renderToStaticMarkup(createElement(CreditMeter, { credits: balance(null) }));
    expect(html).toContain('aria-label="Buy Credits"');
    expect(html).not.toContain("$");
  });
});
