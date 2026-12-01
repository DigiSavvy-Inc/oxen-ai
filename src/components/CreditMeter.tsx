import { OXEN_BILLING_URL, type CreditBalance } from "../lib/api";

/**
 * Buy Credits with the live balance. `providerName` is set when the balance shown is not Oxen's,
 * so it reads "VideoRouter $14.52" and never leaves someone guessing whose money it is.
 */
export function CreditMeter({
  credits,
  providerName,
}: {
  credits: CreditBalance | null;
  providerName?: string | null;
}) {
  const href = credits?.billingUrl || OXEN_BILLING_URL;
  const amount =
    credits?.remaining != null
      ? `${credits.currency === "USD" ? "$" : ""}${credits.remaining.toFixed(2)}`
      : "Buy Credits";
  const label = providerName ? `${providerName} ${amount}` : amount;

  return (
    <a
      className="credit-meter"
      href={href}
      target="_blank"
      rel="noreferrer"
      aria-label={providerName ? `Buy ${providerName} credits` : "Buy Credits"}
    >
      {label}
    </a>
  );
}
