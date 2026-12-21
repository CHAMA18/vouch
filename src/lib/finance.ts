// Client-side mirror of the lending math. All money values are integer minor units (100 ngwee per ZMW).

export function monthlyPayment(principalCents: number, annualRateBps: number, termMonths: number): number {
  if (!principalCents || !termMonths) return 0;
  const r = annualRateBps / 10000 / 12;
  if (r <= 0) return Math.round(principalCents / termMonths);
  return Math.round((principalCents * r) / (1 - Math.pow(1 + r, -termMonths)));
}

export function computeAprBps(principalCents: number, rateBps: number, termMonths: number, feeBps: number): number {
  const payment = monthlyPayment(principalCents, rateBps, termMonths);
  const fee = Math.round((principalCents * feeBps) / 10000);
  const netProceeds = principalCents - fee;
  if (netProceeds <= 0 || !payment) return rateBps;

  const pv = (monthlyRate: number) => {
    if (Math.abs(monthlyRate) < 1e-10) return payment * termMonths;
    return (payment * (1 - Math.pow(1 + monthlyRate, -termMonths))) / monthlyRate;
  };

  if (pv(0) <= netProceeds) return 0;
  let low = 0;
  let high = 1;
  for (let i = 0; i < 90; i += 1) {
    const mid = (low + high) / 2;
    if (pv(mid) > netProceeds) low = mid;
    else high = mid;
  }
  return Math.round(((low + high) / 2) * 12 * 10000);
}

export function offerMath(amountCents: number, rateBps: number, termMonths: number, feeBps: number) {
  const payment = monthlyPayment(amountCents, rateBps, termMonths);
  const feeCents = Math.round((amountCents * feeBps) / 10000);
  return {
    monthlyPaymentCents: payment,
    feeCents,
    totalInterestCents: payment * termMonths - amountCents,
    totalCostCents: payment * termMonths + feeCents,
    aprBps: computeAprBps(amountCents, rateBps, termMonths, feeBps),
  };
}

export function dtiBps(monthlyIncomeCents: number, monthlyDebtsCents: number): number {
  if (!monthlyIncomeCents) return 0;
  return Math.round((monthlyDebtsCents / monthlyIncomeCents) * 10000);
}

export function monthlyHeadroomCents(monthlyIncomeCents: number, monthlyDebtsCents: number): number {
  return Math.max(0, Math.round(monthlyIncomeCents * 0.4) - monthlyDebtsCents);
}
