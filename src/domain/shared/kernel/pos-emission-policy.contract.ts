import type { FiscalSaleDocumentSelection, PoliticaEmisionEmpresa, SeleccionComprobanteVenta } from "./fiscal-emission-policy.contract";

export type PosPaymentMethod = "EFECTIVO" | "DIGITAL" | "MIXTO" | "TARJETA";
export type PosSaleCase = { condicionPago: "CONTADO"; metodoPago: PosPaymentMethod } | { condicionPago: "CREDITO" };
export type PosPolicyAction = "EXIGIR_COMPROBANTE" | "SUGERIR_BOLETA";
export type PosEnvironment = "DEMO" | "PRODUCCION";
export interface PosScope { tenantId: string; emisorRuc: string; entorno: PosEnvironment }
export interface CreatePosPolicy {
  version: 1; operationId: string; politicaId: string; empresaDocumentoId: string;
  emisorRuc: string; entorno: PosEnvironment; caso: PosSaleCase; accion: PosPolicyAction;
}
export interface PosPolicy {
  politicaId: string; operationId: string; caso: PosSaleCase; accion: PosPolicyAction;
  estado: "ACTIVA" | "INACTIVA"; actorId: string; registradaEn: number; revisionAlta: number;
}
export interface PosPolicyRevision { revision: number; activas: string[] }
export interface PosPolicyScope extends PosScope {
  revisionCatalogo: number; revisionOperativa: number; reglas: PosPolicy[]; historial: PosPolicyRevision[];
}
export interface PosPolicyCatalog { version: 1; ambitos: PosPolicyScope[] }
export interface PosPolicyDecision extends PosScope {
  version: 1; operationId: string; ventaId:string; revisionOperativa: number; caso: PosSaleCase; modo: PoliticaEmisionEmpresa["modo"];
  politicaId: string | null; accion: PosPolicyAction | null; documento: SeleccionComprobanteVenta;
  origen: "EMPRESA" | "OPERADOR"; constancia?: string;
}
export interface EffectivePosRule { politicaId: string | null; caso: PosSaleCase; accion: PosPolicyAction }
export const POS_PAYMENT_METHODS: readonly PosPaymentMethod[] = ["EFECTIVO", "DIGITAL", "MIXTO", "TARJETA"];
export const POS_LEGACY_CASES: readonly PosSaleCase[] = [
  { condicionPago: "CONTADO", metodoPago: "DIGITAL" }, { condicionPago: "CONTADO", metodoPago: "MIXTO" }, { condicionPago: "CREDITO" }
];

function record(x: unknown): x is Record<string, unknown> { return !!x && typeof x === "object" && !Array.isArray(x); }
function exact(x: Record<string, unknown>, keys: string[]): boolean {
  return Object.keys(x).length === keys.length && keys.every(k => Object.prototype.hasOwnProperty.call(x, k));
}
function id(x: unknown): x is string { return typeof x === "string" && !!x.trim() && x.length <= 1000; }
function number(x: unknown): x is number { return typeof x === "number" && Number.isSafeInteger(x) && x >= 0; }
function action(x: unknown): x is PosPolicyAction { return x === "EXIGIR_COMPROBANTE" || x === "SUGERIR_BOLETA"; }
function issuer(x: unknown): boolean { return typeof x === "string" && /^\d{11}$/.test(x); }
function environment(x: unknown): boolean { return x === "DEMO" || x === "PRODUCCION"; }
function validCase(x: unknown): x is PosSaleCase {
  return record(x) && (x.condicionPago === "CREDITO" ? exact(x, ["condicionPago"]) :
    x.condicionPago === "CONTADO" && exact(x, ["condicionPago", "metodoPago"]) && POS_PAYMENT_METHODS.some(m => m === x.metodoPago));
}
export function samePosCase(a: PosSaleCase, b: PosSaleCase): boolean {
  return a.condicionPago === "CREDITO" ? b.condicionPago === "CREDITO" : b.condicionPago === "CONTADO" && a.metodoPago === b.metodoPago;
}
export function samePosScope(a: PosScope, b: PosScope): boolean {
  return a.tenantId === b.tenantId && a.emisorRuc === b.emisorRuc && a.entorno === b.entorno;
}
export function assertCreatePosPolicy(x: unknown): asserts x is CreatePosPolicy {
  if (!record(x) || !exact(x, ["version","operationId","politicaId","empresaDocumentoId","emisorRuc","entorno","caso","accion"]) ||
      x.version !== 1 || !id(x.operationId) || !id(x.politicaId) || !id(x.empresaDocumentoId) ||
      !issuer(x.emisorRuc) || !environment(x.entorno) || !validCase(x.caso) || !action(x.accion))
    throw new Error("POS_POLICY_COMMAND_INVALID");
}
export function assertPosPolicyCatalog(x: unknown): asserts x is PosPolicyCatalog {
  const invalid = () => { throw new Error("POS_POLICY_CATALOG_INVALID"); };
  if (!record(x) || x.version !== 1 || !Array.isArray(x.ambitos)) throw new Error("POS_POLICY_CATALOG_INVALID");
  const scopes: PosScope[] = [];
  for (const s of x.ambitos as PosPolicyScope[]) {
    if (!s || !id(s.tenantId) || !issuer(s.emisorRuc) || !environment(s.entorno) || scopes.some(a => samePosScope(a,s)) ||
        !number(s.revisionCatalogo) || !number(s.revisionOperativa) || !Array.isArray(s.reglas) || !Array.isArray(s.historial)) invalid();
    scopes.push(s);
    const rules: PosPolicy[] = [];
    for (const r of s.reglas) {
      if (!r || !id(r.politicaId) || !id(r.operationId) || !id(r.actorId) || !number(r.registradaEn) ||
          !number(r.revisionAlta) || r.revisionAlta < 1 || r.revisionAlta > s.revisionCatalogo ||
          !validCase(r.caso) || !action(r.accion) || (r.estado !== "ACTIVA" && r.estado !== "INACTIVA") ||
          rules.some(p => p.politicaId === r.politicaId || p.operationId === r.operationId ||
            (samePosCase(p.caso,r.caso) && (p.accion === r.accion || (p.estado === "ACTIVA" && r.estado === "ACTIVA"))))) invalid();
      rules.push(r);
    }
    let last = 0;
    for (const h of s.historial) {
      if (!h || !number(h.revision) || h.revision <= last || !Array.isArray(h.activas)) invalid();
      const cases: PosSaleCase[] = [];
      for (const key of h.activas) {
        const found = rules.find(r => r.politicaId === key);
        if (!found || cases.some(c => samePosCase(c,found.caso))) throw new Error("POS_POLICY_CATALOG_INVALID");
        cases.push(found.caso);
      }
      last = h.revision;
    }
    const latest = s.historial[s.historial.length - 1]?.activas ?? [];
    if (last !== s.revisionOperativa || rules.some(r => (r.estado === "ACTIVA") !== latest.includes(r.politicaId))) invalid();
  }
}
export function readPosPolicyScope(value: unknown, scope: PosScope): PosPolicyScope | undefined {
  if (value === undefined) return undefined;
  assertPosPolicyCatalog(value);
  return value.ambitos.find(a => samePosScope(a,scope));
}
export function effectivePosRules(scope: PosPolicyScope | undefined, legacy: boolean, revision = scope?.revisionOperativa ?? 0): EffectivePosRule[] {
  if (revision === 0) return legacy ? POS_LEGACY_CASES.map(caso => ({ politicaId:null, caso, accion:"EXIGIR_COMPROBANTE" })) : [];
  const version = scope?.historial.find(h => h.revision === revision);
  if (!version || !scope) throw new Error("POS_POLICY_REVISION_UNKNOWN");
  return scope.reglas.filter(r => version.activas.includes(r.politicaId));
}
export function evaluatePosDocument(modo: PoliticaEmisionEmpresa["modo"], rules: readonly EffectivePosRule[], caso: PosSaleCase,
  draft?: FiscalSaleDocumentSelection): { rule?: EffectivePosRule; selection?: FiscalSaleDocumentSelection } {
  const rule = modo === "MANUAL" ? rules.find(r => samePosCase(r.caso,caso)) : undefined;
  if (!rule) return { selection: draft };
  if (draft?.origen === "OPERADOR" && (draft.seleccion !== "NINGUNO" || rule.accion === "SUGERIR_BOLETA")) return { rule, selection:draft };
  // The three-field historical format encodes any company-selected receipt as a default.
  return { rule, selection:{ seleccion:"BOLETA", origen:"EMPRESA", politicaAplicada:{ modo:"AUTOMATICA", comprobantePredeterminado:"BOLETA" } } };
}
export function copyPosPolicyDecision(value: unknown, selection?: FiscalSaleDocumentSelection): PosPolicyDecision {
  if (!record(value) || Object.keys(value).some(k=>!["version","operationId","ventaId","tenantId","emisorRuc","entorno","revisionOperativa","caso","modo","politicaId","accion","documento","origen","constancia"].includes(k)) || value.version !== 1 || !id(value.operationId) || !id(value.ventaId) || !id(value.tenantId) ||
      !issuer(value.emisorRuc) || !environment(value.entorno) || !number(value.revisionOperativa) || !validCase(value.caso) ||
      (value.modo !== "MANUAL" && value.modo !== "AUTOMATICA") || !(value.politicaId === null || id(value.politicaId)) ||
      !(value.accion === null || action(value.accion)) || !["BOLETA","FACTURA","NINGUNO"].includes(String(value.documento)) ||
      (value.origen !== "EMPRESA" && value.origen !== "OPERADOR") || (value.constancia !== undefined && !id(value.constancia)) ||
      (selection && (selection.seleccion !== value.documento || selection.origen !== value.origen)))
    throw new Error("POS_POLICY_DECISION_INVALID");
  return { ...(value as unknown as PosPolicyDecision), caso:{ ...value.caso } };
}
