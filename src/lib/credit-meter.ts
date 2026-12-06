import type { CreditBalance } from "./api";

type CreditLabelInput = Pick<CreditBalance, "remaining" | "currency"> | null;

/** Title and amount for the Buy Credits control. A missing balance has no amount. */
export function creditMeterParts(
  credits: CreditLabelInput,
  providerName?: string | null,
): { title: string; amount: string | null } {
  const remaining = credits?.remaining;
  if (credits == null || remaining == null || !Number.isFinite(remaining)) {
    return { title: "Buy Credits", amount: null };
  }
  const money = `${credits.currency === "USD" ? "$" : ""}${remaining.toFixed(2)}`;
  // Always "Buy Credits"; a non-Oxen balance names its provider next to the amount.
  return { title: "Buy Credits", amount: providerName ? `${providerName} ${money}` : money };
}

/**
 * Buy Credits with the live balance. A missing amount stays “Buy Credits” — no invented number.
 * `providerName` is set when the balance shown is not Oxen's, so it reads "Buy Credits · VideoRouter $14.52".
 */
export function creditMeterLabel(credits: CreditLabelInput, providerName?: string | null): string {
  const { title, amount } = creditMeterParts(credits, providerName);
  return amount == null ? title : `${title} · ${amount}`;
}
