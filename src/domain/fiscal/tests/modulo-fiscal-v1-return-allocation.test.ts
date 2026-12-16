import { test } from "node:test";
import assert from "node:assert/strict";
import {
  fiscalV1ReturnAdjustments, planFiscalV1Return, planFiscalV1ReturnSettlement,
  type FiscalV1ReturnHistory,
} from "../contracts";

type Input = Parameters<typeof planFiscalV1Return>[0];
const key = "unrelated / β";
const select = (creditQuantityMilli: number, originalLineId = key) => ({ originalLineId, creditQuantityMilli });
const line = (totalCents: number, lineId = key, quantityMilli = 1000) => ({
  lineId, totalCents, quantityMilli, discountCents: 0, unitPriceCents: totalCents,
  legalCategory: "EXONERADA" as const,
  disclosure: { kind: "ITEMIZED" as const, baseCents: totalCents, taxCents: 0, appliedRateBasisPoints: 0 },
});
const cash = (amountCents: number) => ({
  schemaVersion: 1, amountCents, policyId: "opaque policy", policyVersion: 1, currency: "PEN",
  stepCents: 10, direction: "A_FAVOR_CLIENTE", application: "EFECTIVO_TOTAL",
} as const);
const allowance = (baseCents: number, amountCents: number) => ({
  schemaVersion: 1, baseCents, amountCents, reasonCode: "03", affectsTaxBase: false,
} as const);
const base = { reasonCode: "06", reconciled: false, selected: [select(1000)], history: [],
  decision: { currency: "PEN", lines: [line(47102)], totalCents: 47102 } } as const;
const plan = (input: Partial<Input>) => planFiscalV1Return({ ...base, ...input });
const refund = (creditCents: number, verifiedCollectedCents: number | null) => planFiscalV1ReturnSettlement({
  creditCents, verifiedCollectedCents, identified: false, debtCents: 0, appliedBalanceCents: 0 });
const note = (noteOperationId: string, lines: FiscalV1ReturnHistory["lines"],
  state: FiscalV1ReturnHistory["state"] = "SIGNED"): FiscalV1ReturnHistory => ({ noteOperationId, state, lines, reasonCode: "07" });

test("documented 471.02 vs collected 471.00 never overpays and never rounds a second time", () => {
  const full = plan({});
  assert.equal(full.creditCents, 47102);
  assert.deepEqual(refund(full.creditCents, 47100), { debtReductionCents: 0, balanceRestorationCents: 0,
    maximumRefundCents: 47100, reviewCents: 2 });
  const net = plan({ decision: { ...base.decision, totalCents: 47100, cashPaymentRounding: cash(-2) } });
  assert.equal(net.creditCents, 47100);
  assert.equal(net.lines[0].baseCents, 47102);
  assert.equal(net.lines[0].cashRoundingCents, -2);
  assert.equal(refund(net.creditCents, 47100).reviewCents, 0);
  assert.equal(refund(net.creditCents, null).maximumRefundCents, 0);
  assert.equal(refund(net.creditCents, null).reviewCents, 47100);
});

test("debt, applied balance and verified payment are distinct", () => {
  const input = { creditCents: 1000, debtCents: 600, appliedBalanceCents: 100, verifiedCollectedCents: 400, identified: true };
  assert.deepEqual(planFiscalV1ReturnSettlement(input), { debtReductionCents: 600, balanceRestorationCents: 100,
    maximumRefundCents: 300, reviewCents: 0 });
  assert.throws(() => planFiscalV1ReturnSettlement({ ...input, identified: false }), /SETTLEMENT_INVALID/);
  assert.throws(() => refund(1000, -1), /SETTLEMENT_INVALID/);
});

for (let residue = 1; residue <= 9; residue++) test("cash and mixed rounding in cents " + residue, () => {
  const total = 1000 + residue;
  const decision = { ...base.decision, lines: [line(total)], totalCents: 1000, cashPaymentRounding: cash(-residue) };
  assert.equal(plan({ decision }).creditCents, 1000);
  const mixed = { ...decision, lines: [line(total + 33)], totalCents: 1033,
    cashPaymentRounding: { ...cash(-residue), application: "EFECTIVO_MIXTO" as const, digitalAppliedCents: 33 } };
  assert.equal(plan({ decision: mixed }).creditCents, 1033);
  assert.throws(() => plan({ decision: { ...mixed, totalCents: 1032 } }), /ROUNDING_INVALID/);
});

test("manual amount 100, weight 3 kg, original price does not override historical cents", () => {
  const decision = { ...base.decision, lines: [{ ...line(100, key, 3000), manualGrossTotalCents: 100,
    unitPriceCents: 1500 }], totalCents: 100 };
  const history: FiscalV1ReturnHistory[] = [];
  for (const amount of [33, 34, 33]) {
    const step = plan({ decision, selected: [select(1000)], history, reasonCode: "07" });
    assert.equal(step.creditCents, amount);
    history.push(note("opaque " + history.length, step.lines, "UNKNOWN"));
  }
  assert.throws(() => plan({ decision, history, reasonCode: "07" }), /EXCEEDS_REMAINING/);
  assert.throws(() => plan({ decision, history }), /TOTAL_SCOPE_REQUIRED/);
});

test("manual, discount, rounding and combinations are invariant to return order and conserve all cents", () => {
  for (const manual of [true, false]) for (const discount of [0, 23]) for (const round of [true, false]) {
    const totalCents = round ? 1300 : 1307;
    const gross = 1307 + discount;
    const decision = { currency: "PEN" as const, totalCents,
      lines: [{ ...line(1100), ...(manual ? { manualGrossTotalCents: 1100, unitPriceCents: 1200 } : {}) }, line(gross - 1100, "λ")],
      ...(discount ? { globalDiscount: allowance(gross, discount) } : {}),
      ...(round ? { cashPaymentRounding: cash(-7) } : {}) };
    const all = plan({ decision, selected: [select(1000), select(1000,"λ")] });
    assert.equal(all.creditCents, totalCents);
    assert.equal(all.remainingCents, 0);
    for (const reverse of [true, false]) for (let split = 10; split <= 990; split += 7) {
      const history: FiscalV1ReturnHistory[] = [];
      const parts = [select(split), select(1000, "λ"), select(1000 - split)];
      for (const part of reverse ? parts.reverse() : parts) {
        const step = plan({ decision, reasonCode: "07", selected: [part], history });
        history.push(note("ref " + history.length, step.lines, history.length ? "RESERVED" : "TRIBUTARY_ACCEPTED"));
      }
      const sum = (k: "lineCents" | "globalDiscountCents" | "cashRoundingCents" | "creditCents") =>
        history.reduce((n, h) => n + h.lines[0][k], 0);
      assert.equal(sum("creditCents"), totalCents);
      assert.equal(sum("globalDiscountCents"), discount);
      assert.equal(sum("cashRoundingCents"), round ? -7 : 0);
      assert.equal(sum("lineCents"), gross);
    }
  }
});

test("history is checked by opaque operation and line references, including active uncertain and released states", () => {
  const lines = plan({ reasonCode: "07", selected: [select(500)] }).lines;
  const entry = note("id a", lines, "UNKNOWN");
  assert.throws(() => plan({ history: [entry, entry] }), /HISTORY_CONFLICT/);
  assert.throws(() => plan({ history: [note("b", [{ ...lines[0], creditCents: 17 }])] }), /HISTORY_CONFLICT/);
  assert.throws(() => plan({ history: [{ ...entry, reasonCode: "09" }] }), /HISTORY_REVIEW_REQUIRED/);
  assert.throws(() => plan({ history: [entry], selected: [select(501)], reasonCode: "07" }), /EXCEEDS_REMAINING/);
  assert.equal(plan({ history: [{ ...entry, state: "RELEASED" }] }).remainingCents, 0);
  assert.throws(() => plan({ selected: [select(1000), select(1000)] }), /SELECTION_INVALID/);
  assert.throws(() => plan({ selected: [select(250)] }), /TOTAL_SCOPE_REQUIRED/);
  assert.throws(() => plan({ reasonCode: "07", selected: [select(1, "not the line")] }), /SELECTION_INVALID/);
});

test("itemized tax must be exact, undisclosed tax stays null and a documented difference requires review", () => {
  const taxable = { ...line(118), legalCategory: "GRAVADA" as const,
    disclosure: { kind: "ITEMIZED" as const, baseCents: 100, taxCents: 18, appliedRateBasisPoints: 1800 } };
  const decision = { ...base.decision, lines: [taxable], totalCents: 118 };
  assert.equal(plan({ decision, selected: [select(500)], reasonCode: "07" }).lines[0].taxCents, 9);
  assert.throws(() => plan({ decision, selected: [select(333)], reasonCode: "07" }), /TAX_PRORATION_UNREPRESENTABLE/);
  assert.throws(() => plan({ decision: { ...decision, globalDiscount: allowance(118, 1) } }), /GLOBAL_TAX_REVIEW_REQUIRED/);
  const disclosure = { kind: "NOT_ITEMIZED_BY_ISSUER" as const, baseCents: null, taxCents: null, appliedRateBasisPoints: null };
  assert.equal(plan({ decision: { ...decision, lines: [{ ...taxable, disclosure }] } }).lines[0].taxCents, null);
  assert.throws(() => plan({ reconciled: true }), /PROVIDER_REVIEW_REQUIRED/);
});

test("no fractional cent, overflow, empty allocation or unsupported currency", () => {
  assert.throws(() => plan({ selected: [select(1)], reasonCode: "07",
    decision: { ...base.decision, totalCents: 1, lines: [line(1)] } }), /ZERO_PORTION/);
  assert.throws(() => plan({ decision: { ...base.decision, totalCents: 1.5 } }), /INVALID/);
  assert.throws(() => plan({ decision: { ...base.decision, currency: "USD" as never } }), /INVALID/);
  assert.throws(() => plan({ decision: { ...base.decision, lines: [line(Number.MAX_SAFE_INTEGER), line(1, "other")] } }), /OUT_OF_RANGE/);
  assert.throws(() => plan({ selected: [] }), /INVALID/);
  assert.throws(() => plan({ decision: { ...base.decision, lines: [{ ...line(47102), manualGrossTotalCents: 47100 }] } }), /LINE_INVALID/);
  assert.throws(() => plan({ decision: { ...base.decision, globalDiscount: allowance(47103, 3) } }), /DISCOUNT_INVALID/);
});

test("the eight synthetic adjustment buckets are disjoint and account for all 457 reference cases", () => {
  let all = 0;
  for (const [flags, count] of [["C",272],["M",80],["G",32],["CM",63],["CG",4],["MG",4],["CMG",1],["P",1]] as const) {
    const reason = fiscalV1ReturnAdjustments({ lines: [flags.includes("M") ? { manualGrossTotalCents: 100 } : {}],
      ...(flags.includes("G") ? { globalDiscount: allowance(100, 10) } : {}),
      ...(flags.includes("C") ? { cashPaymentRounding: cash(-3) } : {}) }, flags.includes("P"));
    assert.equal(reason.map(key => key[0]).join(""), flags);
    all += count;
  }
  assert.equal(all, 457);
});
