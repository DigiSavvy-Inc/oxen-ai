import { OXEN_BILLING_URL, type CreditBalance } from "../lib/api";
import { creditMeterLabel, creditMeterParts } from "../lib/credit-meter";

/**
 * Buy Credits with the live balance. `providerName` is set when the balance shown is not Oxen's,
 * so it reads "Buy Credits · VideoRouter $14.52" and never leaves someone guessing whose money it is.
 */
export function CreditMeter({
  credits,
  providerName,
}: {
  credits: CreditBalance | null;
  providerName?: string | null;
}) {
  const href = credits?.billingUrl || OXEN_BILLING_URL;
  const { title, amount } = creditMeterParts(credits, providerName);
  const label = creditMeterLabel(credits, providerName);

  return (
    <a className="credit-meter" href={href} target="_blank" rel="noreferrer" aria-label={label}>
      <span className="credit-meter-title">{title}</span>
      {amount ? (
        <span className="credit-meter-amount">
          <span className="credit-meter-sep"> · </span>
          {amount}
        </span>
      ) : null}
    </a>
  );
}
