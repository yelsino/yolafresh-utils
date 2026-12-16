import { assertFiscalCashPaymentRounding } from "./cash-payment-rounding.contract";
import { assertFiscalV1GlobalDiscount } from "./global-discount.contract";
import { prorateFiscalV1CreditCents as share } from "./modulo-fiscal-v1-credit-economics";
import type { FiscalV1PreparedDecision, FiscalV1PreparedLine } from "./modulo-fiscal-v1.contract";
import { calculateSaleLineGrossCents } from "../../ventas/contracts/sale-line-money";

type Source = Pick<FiscalV1PreparedDecision, "currency" | "totalCents" | "globalDiscount" | "cashPaymentRounding"> & {
  readonly lines: readonly Pick<FiscalV1PreparedLine, "lineId" | "quantityMilli" | "unitPriceCents" | "discountCents" |
    "totalCents" | "manualGrossTotalCents" | "disclosure" | "legalCategory">[];
};
export type FiscalV1ReturnAdjustment = "CASH_ROUNDING" | "MANUAL_AMOUNT" | "GLOBAL_DISCOUNT" | "PROVIDER_RECONCILIATION";

export function fiscalV1ReturnAdjustments(decision: Pick<Source, "globalDiscount" | "cashPaymentRounding"> &
    { readonly lines: readonly { readonly manualGrossTotalCents?: number }[] }, reconciled: boolean) {
  const result: FiscalV1ReturnAdjustment[] = [];
  if (decision.cashPaymentRounding !== undefined) result.push("CASH_ROUNDING");
  if (decision.lines.some(row => row.manualGrossTotalCents !== undefined)) result.push("MANUAL_AMOUNT");
  if (decision.globalDiscount !== undefined) result.push("GLOBAL_DISCOUNT");
  if (reconciled) result.push("PROVIDER_RECONCILIATION");
  return result;
}

type Selection = Readonly<{ originalLineId: string; creditQuantityMilli: number }>;
export type FiscalV1ReturnPortion = Selection & Readonly<{
  lineCents: number; globalDiscountCents: number; cashRoundingCents: number;
  creditCents: number; baseCents: number | null; taxCents: number | null;
}>;
export type FiscalV1ReturnHistory = Readonly<{
  noteOperationId: string;
  state: "RESERVED" | "UNKNOWN" | "SIGNED" | "TRIBUTARY_ACCEPTED" | "RELEASED";
  reasonCode: string;
  lines: readonly FiscalV1ReturnPortion[];
}>;

const fail = (suffix: string): never => { throw new Error("FISCAL_V1_RETURN_" + suffix); };
const valid = (n: number, min = 0) => Number.isSafeInteger(n) && n >= min;
const safe = (n: bigint) => n > BigInt(Number.MAX_SAFE_INTEGER) || n < 0n ? fail("OUT_OF_RANGE") : Number(n);
const identifier = (id: string) => typeof id === "string" && id.trim().length > 0;

/**
 * Deterministic review of an already validated original. No eligibility, signing or payment authority.
 * Split document adjustments once in original line order. On each line, prorate each allowance
 * over the accumulated cents it actually reduces. This keeps every successive component monotone.
 */
export function planFiscalV1Return(input: Readonly<{
  decision: Source; reconciled: boolean; reasonCode: "06" | "07";
  selected: readonly Selection[]; history: readonly FiscalV1ReturnHistory[];
}>) {
  const { decision, reasonCode, selected, history } = input;
  if (input.reconciled !== false) return fail("PROVIDER_REVIEW_REQUIRED");
  if (decision.currency !== "PEN" || !valid(decision.totalCents, 1) || !decision.lines.length ||
      new Set(decision.lines.map(l => l.lineId)).size !== decision.lines.length ||
      !["06", "07"].includes(reasonCode) || !selected.length || !Array.isArray(history)) return fail("INVALID");
  let sum = 0n;
  for (const line of decision.lines) {
    const tax = line.disclosure;
    if (!identifier(line.lineId) || !valid(line.totalCents, 1) || !valid(line.quantityMilli, 1) ||
        !valid(line.unitPriceCents) || !valid(line.discountCents) || !["EXONERADA", "INAFECTA", "GRAVADA"].includes(line.legalCategory) ||
        (line.manualGrossTotalCents !== undefined ? line.manualGrossTotalCents !== line.totalCents || line.discountCents !== 0 :
          calculateSaleLineGrossCents(line) !== BigInt(line.totalCents) + BigInt(line.discountCents))) return fail("LINE_INVALID");
    if (!tax || (tax.kind === "ITEMIZED" ? !valid(tax.baseCents) || !valid(tax.taxCents) ||
        tax.baseCents + tax.taxCents !== line.totalCents ||
        (line.legalCategory === "GRAVADA" ? !valid(tax.appliedRateBasisPoints, 1) : tax.taxCents !== 0 || tax.appliedRateBasisPoints !== 0) :
        tax.kind !== "NOT_ITEMIZED_BY_ISSUER" || tax.taxCents !== null || tax.baseCents !== null || tax.appliedRateBasisPoints !== null))
      return fail("TAX_INVALID");
    sum += BigInt(line.totalCents);
  }
  const { globalDiscount, cashPaymentRounding } = decision;
  if (globalDiscount !== undefined) {
    assertFiscalV1GlobalDiscount(globalDiscount, safe(sum));
    if (decision.lines.some(l => l.legalCategory === "GRAVADA")) return fail("GLOBAL_TAX_REVIEW_REQUIRED");
  }
  const discount = BigInt(globalDiscount?.amountCents ?? 0), preCash = sum - discount;
  if (cashPaymentRounding !== undefined)
    assertFiscalCashPaymentRounding(cashPaymentRounding, safe(preCash), decision.totalCents);
  const reduction = -BigInt(cashPaymentRounding?.amountCents ?? 0);
  if (safe(preCash - reduction) !== decision.totalCents) return fail("TOTAL_MISMATCH");

  let accumulated = 0n, distributed = 0n, rounded = 0n;
  const targets = new Map(decision.lines.map(line => {
    const cents = BigInt(line.totalCents), sold = BigInt(line.quantityMilli);
    accumulated += cents;
    const discountTarget = share(discount, sum, accumulated);
    const cashTarget = share(reduction, preCash, accumulated - discountTarget);
    const allowance = discountTarget - distributed, cash = cashTarget - rounded;
    distributed = discountTarget;
    rounded = cashTarget;
    if (cents <= allowance + cash) return fail("ZERO_LINE_REVIEW_REQUIRED");
    const target = (q: bigint) => {
      if (q < 0n || q > sold) return fail("EXCEEDS_REMAINING");
      const amount = share(cents, sold, q);
      const d = share(allowance, cents, amount);
      const r = share(cash, cents - allowance, amount - d);
      const tax = line.disclosure;
      let taxCents: bigint | null = null;
      if (tax.kind === "ITEMIZED") {
        if (line.legalCategory === "GRAVADA" &&
            (BigInt(tax.taxCents) * q % sold || BigInt(tax.baseCents) * q % sold)) return fail("TAX_PRORATION_UNREPRESENTABLE");
        taxCents = BigInt(tax.taxCents) * q / sold;
      }
      return { amount, d, r, taxCents };
    };
    const state = { target, sold, used: 0n };
    return [line.lineId, state] as const;
  }));
  const portion = (selectedLine: Selection): FiscalV1ReturnPortion => {
    const { originalLineId, creditQuantityMilli } = selectedLine;
    const row = targets.get(originalLineId);
    if (!row || !valid(creditQuantityMilli, 1)) return fail("SELECTION_INVALID");
    const from = row.target(row.used), to = row.target(row.used + BigInt(creditQuantityMilli));
    row.used += BigInt(creditQuantityMilli);
    const amount = to.amount - from.amount, allowance = to.d - from.d, cash = to.r - from.r;
    const taxCents = from.taxCents === null || to.taxCents === null ? null : safe(to.taxCents - from.taxCents);
    if (amount <= allowance + cash) return fail("ZERO_PORTION_REVIEW_REQUIRED");
    return { originalLineId, creditQuantityMilli, lineCents: safe(amount), globalDiscountCents: safe(allowance),
      cashRoundingCents: cash === 0n ? 0 : -safe(cash), creditCents: safe(amount - allowance - cash),
      taxCents, baseCents: taxCents === null ? null : safe(amount - BigInt(taxCents)) };
  };
  const uniqueLines = (lines: readonly Selection[]) =>
    lines.length > 0 && new Set(lines.map(l => l.originalLineId)).size === lines.length;
  const seen = new Set<string>();
  let used = 0n;
  for (const previous of history) {
    if (!identifier(previous.noteOperationId) || seen.has(previous.noteOperationId)) return fail("HISTORY_CONFLICT");
    seen.add(previous.noteOperationId);
    if (previous.state === "RELEASED") continue;
    if (!["RESERVED", "UNKNOWN", "SIGNED", "TRIBUTARY_ACCEPTED"].includes(previous.state) ||
        previous.reasonCode !== "07" || !uniqueLines(previous.lines)) return fail("HISTORY_REVIEW_REQUIRED");
    for (const prior of previous.lines) {
      const expected = portion(prior);
      if ((Object.keys(expected) as (keyof FiscalV1ReturnPortion)[]).some(k => expected[k] !== prior[k]))
        return fail("HISTORY_CONFLICT");
      used += BigInt(prior.creditCents);
    }
  }
  if (selected.some(s => !valid(s.creditQuantityMilli, 1)) || !uniqueLines(selected)) return fail("SELECTION_INVALID");
  if (reasonCode === "06" && (used || selected.length !== targets.size ||
      selected.some(s => targets.get(s.originalLineId)?.sold !== BigInt(s.creditQuantityMilli)))) return fail("TOTAL_SCOPE_REQUIRED");
  const lines = selected.map(portion);
  const creditCents = lines.reduce((total, l) => total + BigInt(l.creditCents), 0n);
  return { version: 1 as const, lines, priorCents: safe(used), creditCents: safe(creditCents),
    remainingCents: safe(BigInt(decision.totalCents) - used - creditCents) };
}

/** Inputs are verified remaining balances, after reservations and actual prior payments. */
export function planFiscalV1ReturnSettlement(input: Readonly<{
  creditCents: number; identified: boolean; debtCents: number; appliedBalanceCents: number;
  verifiedCollectedCents: number | null;
}>) {
  const { creditCents, identified, debtCents, appliedBalanceCents, verifiedCollectedCents } = input;
  if (!valid(creditCents, 1) || typeof identified !== "boolean" || !valid(debtCents) || !valid(appliedBalanceCents) ||
      (verifiedCollectedCents !== null && !valid(verifiedCollectedCents)) ||
      (!identified && (debtCents || appliedBalanceCents))) return fail("SETTLEMENT_INVALID");
  const debtReductionCents = Math.min(debtCents, creditCents);
  const balanceRestorationCents = Math.min(appliedBalanceCents, creditCents - debtReductionCents);
  const remainder = creditCents - debtReductionCents - balanceRestorationCents;
  const maximumRefundCents = Math.min(remainder, verifiedCollectedCents ?? 0);
  return { debtReductionCents, balanceRestorationCents, maximumRefundCents, reviewCents: remainder - maximumRefundCents };
}
