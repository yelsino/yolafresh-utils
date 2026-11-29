import { validarVentaCobro, type VentaCobroSnapshot } from "../../ventas/contracts/venta-cobro.contract";
import type { VentaRedondeoSnapshot } from "../../ventas/entities/VentaSnapshot";

/** Only the cash component is rounded. Digital tender is already settled in cents. */
export type FiscalCashPaymentRounding = {
  readonly schemaVersion: 1;
  readonly amountCents: number;
  /** Opaque policy reference; its text does not determine payment semantics. */
  readonly policyId: string;
  readonly policyVersion: number;
  readonly currency: "PEN";
  readonly stepCents: 10;
  readonly direction: "A_FAVOR_CLIENTE";
} & (
  | { readonly application: "EFECTIVO_TOTAL" }
  | { readonly application: "EFECTIVO_MIXTO"; readonly digitalAppliedCents: number }
);

/** Historical full-cash records retain their original shape and digest. */
export function assertFiscalCashPaymentRounding(
  value: unknown,
  preTotalCents: number,
  payableCents?: number,
): asserts value is FiscalCashPaymentRounding {
  const fail = (): never => { throw new Error("FISCAL_CASH_PAYMENT_ROUNDING_INVALID"); };
  if (!value || typeof value !== "object" || Array.isArray(value)) return fail();
  const row = value as Record<string, unknown>;
  const keys = ["schemaVersion", "amountCents", "policyId", "policyVersion", "currency", "stepCents", "direction", "application"];
  let cashBeforeRounding = preTotalCents;
  if (row.application === "EFECTIVO_MIXTO") {
    keys.push("digitalAppliedCents");
    const digital = row.digitalAppliedCents;
    if (typeof digital !== "number" || !Number.isSafeInteger(digital) || digital <= 0 || digital >= preTotalCents) return fail();
    cashBeforeRounding -= digital;
  } else if (row.application !== "EFECTIVO_TOTAL") return fail();
  if (Object.keys(row).length !== keys.length || keys.some(key => !Object.prototype.hasOwnProperty.call(row, key)) ||
      row.schemaVersion !== 1 || typeof row.policyId !== "string" || !row.policyId.trim() ||
      !Number.isSafeInteger(row.policyVersion) || Number(row.policyVersion) < 1 ||
      row.currency !== "PEN" || row.stepCents !== 10 || row.direction !== "A_FAVOR_CLIENTE" ||
      !Number.isSafeInteger(preTotalCents) || preTotalCents <= 0 ||
      !Number.isSafeInteger(row.amountCents) || Number(row.amountCents) < -9 || Number(row.amountCents) > -1 ||
      row.amountCents !== -(cashBeforeRounding % 10)) return fail();
  const expected = preTotalCents + Number(row.amountCents);
  if (!Number.isSafeInteger(expected) || expected <= 0 ||
      payableCents !== undefined && (!Number.isSafeInteger(payableCents) || payableCents !== expected)) return fail();
}

/** Derive the adjustment from the same frozen collection at both ends of checkout. */
export function fiscalCashPaymentRoundingFromCollection(source: VentaRedondeoSnapshot,
  collection: VentaCobroSnapshot | undefined, preTotalCents: number, payableCents: number): FiscalCashPaymentRounding {
  const cents = (value: number): number => {
    const scaled = value * 100, rounded = Math.round(scaled);
    if (!Number.isFinite(value) || !Number.isSafeInteger(rounded) || Math.abs(scaled - rounded) > 0.000001)
      throw new Error("FISCAL_CASH_PAYMENT_ROUNDING_INVALID");
    return rounded;
  };
  if (!collection || !validarVentaCobro(collection, payableCents / 100).valida)
    throw new Error("FISCAL_V1_CASH_PAYMENT_EVIDENCE_REQUIRED");
  const digital = collection.pagosDigitales.reduce((sum, payment) => sum + cents(payment.montoAplicado), 0);
  if (source.aplicacion === "EFECTIVO_TOTAL" && collection.pagosDigitales.length !== 0 ||
      source.aplicacion === "EFECTIVO_MIXTO" && digital <= 0 ||
      cents(collection.efectivoAplicado) !== payableCents - digital)
    throw new Error("FISCAL_V1_CASH_PAYMENT_EVIDENCE_REQUIRED");
  const rounding = { schemaVersion: source.schemaVersion, amountCents: cents(source.monto),
    policyId: source.politicaId, policyVersion: source.politicaVersion, currency: source.moneda,
    stepCents: cents(source.paso), direction: source.direccion, application: source.aplicacion,
    ...(source.aplicacion === "EFECTIVO_MIXTO" && { digitalAppliedCents: digital }) };
  assertFiscalCashPaymentRounding(rounding, preTotalCents, payableCents);
  return rounding;
}
