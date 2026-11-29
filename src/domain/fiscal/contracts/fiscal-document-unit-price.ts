import { calculateSaleLineGrossCents } from "../../ventas/contracts/sale-line-money";
import type { FiscalV1PreparedLine } from "./modulo-fiscal-v1.contract";
import type { FiscalDocumentLine } from "./comprobante-electronico.contract";

type PricedLine = Pick<FiscalV1PreparedLine, "quantityMilli" | "unitPriceCents" | "manualGrossTotalCents" | "totalCents" | "discountCents">;
type DocumentaryPrice = Readonly<{ cents: number; decimal?: string }>;

export function fiscalDocumentGrossCents(unitPriceCents: number, quantity: string): bigint | null {
  if (!Number.isSafeInteger(unitPriceCents) || unitPriceCents < 0 ||
      !/^(?:0|[1-9]\d{0,11})(?:\.\d{1,10})?$/.test(quantity)) return null;
  const [whole, fraction = ""] = quantity.split(".");
  const denominator = 10n ** BigInt(fraction.length);
  return (BigInt(unitPriceCents) * BigInt(whole + fraction) * 2n + denominator) / (denominator * 2n);
}

export function fiscalV1LineHasFractionalCents(line: Pick<PricedLine, "quantityMilli" | "unitPriceCents" | "manualGrossTotalCents">): boolean {
  if (!Number.isSafeInteger(line.quantityMilli) || line.quantityMilli <= 0) return false;
  const q = BigInt(line.quantityMilli);
  return line.manualGrossTotalCents === undefined
    ? Number.isSafeInteger(line.unitPriceCents) && line.unitPriceCents > 0 && BigInt(line.unitPriceCents) * q % 1000n !== 0n
    : Number.isSafeInteger(line.manualGrossTotalCents) && line.manualGrossTotalCents > 0 && BigInt(line.manualGrossTotalCents) * 1000n % q !== 0n;
}

/** The charged line is in cents. A documentary unit price may need up to ten decimal places. */
export function fiscalV1DocumentUnitPrice(line: PricedLine): DocumentaryPrice {
  const gross = line.manualGrossTotalCents;
  if (gross === undefined) return { cents: line.unitPriceCents };
  if (!Number.isSafeInteger(gross) || gross <= 0 || line.discountCents !== 0 || gross !== line.totalCents ||
      !Number.isSafeInteger(line.quantityMilli) || line.quantityMilli <= 0 ||
      !Number.isSafeInteger(line.unitPriceCents) || line.unitPriceCents < 0)
    throw new Error("FISCAL_V1_MANUAL_TOTAL_INVALID");
  const quantity = BigInt(line.quantityMilli), numerator = BigInt(gross) * 1000n;
  const rounded = (numerator + quantity / 2n) / quantity;
  if (rounded > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error("FISCAL_V1_MANUAL_TOTAL_UNIT_PRICE_INEXACT");
  const cents = Number(rounded);
  // Preserve the exact documentary price on previously issued manual lines.
  if (numerator % quantity === 0n) return { cents };
  if (line.unitPriceCents > 0 && calculateSaleLineGrossCents(line) === BigInt(gross))
    return { cents: line.unitPriceCents };
  if (cents > 0 && calculateSaleLineGrossCents({ quantityMilli: line.quantityMilli, unitPriceCents: cents }) === BigInt(gross))
    return { cents };

  const scaled = (numerator * 100_000_000n + quantity / 2n) / quantity;
  if (scaled <= 0n || (scaled * quantity + 50_000_000_000n) / 100_000_000_000n !== BigInt(gross))
    throw new Error("FISCAL_V1_MANUAL_TOTAL_UNIT_PRICE_INEXACT");
  const fraction = String(scaled % 10_000_000_000n).padStart(10, "0").replace(/0+$/, "");
  return { cents, decimal: `${scaled / 10_000_000_000n}.${fraction}` };
}

/** The public document already contains the exact manual amount and quantity. */
export function fiscalSignedLineUnitPrice(line: Pick<FiscalDocumentLine, "quantity" | "unitPriceCents" | "manualGrossTotalCents" | "totalCents" | "discountCents">): DocumentaryPrice {
  if (line.manualGrossTotalCents === undefined) return { cents: line.unitPriceCents };
  const gross = line.manualGrossTotalCents;
  const expected = typeof line.quantity === "string" ? fiscalDocumentGrossCents(line.unitPriceCents, line.quantity) : null;
  if (expected === null || !Number.isSafeInteger(gross) || gross <= 0 || gross !== line.totalCents || line.discountCents !== 0)
    throw new Error("FISCAL_V1_MANUAL_TOTAL_INVALID");
  if (expected === BigInt(gross)) return { cents: line.unitPriceCents };
  const [whole, rawFraction = ""] = line.quantity.split(".");
  const fraction = rawFraction.replace(/0+$/, "");
  if (fraction.length > 3) throw new Error("FISCAL_V1_MANUAL_TOTAL_INVALID");
  return fiscalV1DocumentUnitPrice({ ...line, quantityMilli: Number(whole + fraction.padEnd(3, "0")) });
}
