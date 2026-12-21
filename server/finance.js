// All money is stored in integer minor units (100 ngwee per ZMW). Rates and APR are stored in basis points (1% = 100 bps).

export function monthlyPayment(principalCents, annualRateBps, termMonths) {
  const months = Number(termMonths);
  if (!principalCents || !months) return 0;
  const r = Number(annualRateBps) / 10000 / 12;
  if (r <= 0) return Math.round(principalCents / months);
  const payment = (principalCents * r) / (1 - Math.pow(1 + r, -months));
  return Math.round(payment);
}

// APR is the monthly IRR of the cash flows, with the origination fee taken out of the principal.
export function computeAprBps(principalCents, rateBps, termMonths, feeBps) {
  const payment = monthlyPayment(principalCents, rateBps, termMonths);
  const fee = Math.round((principalCents * feeBps) / 10000);
  const netProceeds = principalCents - fee;
  if (netProceeds <= 0 || !payment) return Number(rateBps);

  const pv = (monthlyRate) => {
    if (Math.abs(monthlyRate) < 1e-10) return payment * termMonths;
    return payment * (1 - Math.pow(1 + monthlyRate, -termMonths)) / monthlyRate;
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

export function offerMath(amountCents, rateBps, termMonths, feeBps) {
  const payment = monthlyPayment(amountCents, rateBps, termMonths);
  const feeCents = Math.round((amountCents * feeBps) / 10000);
  const totalInterestCents = payment * termMonths - amountCents;
  return {
    monthlyPaymentCents: payment,
    feeCents,
    totalInterestCents,
    totalCostCents: payment * termMonths + feeCents,
    aprBps: computeAprBps(amountCents, rateBps, termMonths, feeBps),
  };
}

export function dtiBps(monthlyIncomeCents, monthlyDebtsCents) {
  if (!monthlyIncomeCents) return 0;
  return Math.round((monthlyDebtsCents / monthlyIncomeCents) * 10000);
}

// Conservative monthly headroom: 40% of verified net income minus current commitments.
export function monthlyHeadroomCents(monthlyIncomeCents, monthlyDebtsCents) {
  return Math.max(0, Math.round(monthlyIncomeCents * 0.4) - monthlyDebtsCents);
}

function addMonthsClamped(date, months) {
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth() + months;
  const day = date.getUTCDate();
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return new Date(Date.UTC(year, month, Math.min(day, lastDay)));
}

export function buildRepaymentSchedule(offer, acceptedAt = new Date()) {
  const termMonths = Number(offer.termMonths ?? offer.term_months);
  const amountCents = Number(offer.amountCents ?? offer.amount_cents);
  const rateBps = Number(offer.rateBps ?? offer.rate_bps);
  const feeBps = Number(offer.feeBps ?? offer.fee_bps ?? 0);
  const monthly = Number(offer.monthlyPaymentCents ?? offer.monthly_payment_cents)
    || monthlyPayment(amountCents, rateBps, termMonths);
  const start = acceptedAt instanceof Date ? acceptedAt : new Date(acceptedAt);
  const monthlyRate = rateBps / 10000 / 12;
  let balance = amountCents;
  const installments = [];
  let totalInterest = 0;
  for (let number = 1; number <= termMonths; number += 1) {
    const interest = Math.round(balance * monthlyRate);
    let payment = monthly;
    let principal = payment - interest;
    if (number === termMonths || principal >= balance) {
      principal = balance;
      payment = principal + interest;
    }
    balance = Math.max(0, balance - principal);
    totalInterest += interest;
    const due = addMonthsClamped(start, number);
    installments.push({
      number,
      dueDate: due.toISOString().slice(0, 10),
      paymentCents: payment,
      principalCents: principal,
      interestCents: interest,
      balanceCents: balance,
    });
  }
  return {
    principalCents: amountCents,
    feeCents: Math.round((amountCents * feeBps) / 10000),
    totalInterestCents: totalInterest,
    monthlyPaymentCents: monthly,
    termMonths,
    firstDueDate: installments[0]?.dueDate || null,
    installments,
  };
}
