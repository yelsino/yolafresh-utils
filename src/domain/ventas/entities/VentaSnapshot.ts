import { copyPosPolicyDecision, type PosPolicyDecision } from "../../shared/kernel/pos-emission-policy.contract";
import type { Cliente } from "../../personas/contracts/persons.contract";
import {
  validarBeneficiarioEnVenta,
  type BeneficiarioCongelado,
} from "../../personas/contracts/beneficiario.contract";
import type { IUsuario } from "../../personas/contracts/usuario.contract";
import type { ActorInventarioSnapshot } from "../../inventario/contracts/inventory-quantity.contract";
import {
  CondicionPagoVenta,
  normalizarProcedenciaComercial,
  ProcedenciaComercialEnum,
  VentaState,
} from "../../shared/kernel/enums";
import type { MonedaEmpresa } from "../../shared/kernel/empresa.contract";
import { assertFiscalSaleDocumentSelection, copyFiscalSaleDocumentSelection,
  type FiscalSaleDocumentSelection } from "../../shared/kernel/fiscal-emission-policy.contract";
import type { IVenta } from "./Venta";
import {
  copiarVentaCobro,
  validarVentaCobro,
  type VentaCobroSnapshot,
} from "../contracts/venta-cobro.contract";

export const VENTA_SNAPSHOT_TYPE = "venta_snapshot" as const;
export const VENTA_INVENTORY_PLAN_SCHEMA = "venta_inventory_plan_v2" as const;
export const VENTA_INVENTORY_PLAN_VERSION = 1 as const;

type VentaSnapshotActorSource =
  | VentaSnapshotActor
  | Cliente
  | IUsuario
  | {
      id?: string | null;
      nombre?: string;
      nombres?: string;
      apellidos?: string;
      username?: string;
      email?: string;
      razonSocial?: string;
      nombreComercial?: string;
    }
  | null
  | undefined;

export interface VentaSnapshotActor {
  id?: string | null;
  nombre: string;
}

export const MOTIVOS_DESCUENTO_VENTA = [
  "FALTA_SENCILLO",
  "CORTESIA",
  "PRECIO_ACORDADO",
  "PROMOCION_MANUAL",
  "OTRO",
] as const;

export type MotivoDescuentoVenta = (typeof MOTIVOS_DESCUENTO_VENTA)[number];

export interface VentaDescuentoSnapshot {
  schemaVersion: 1;
  monto: number;
  motivo: MotivoDescuentoVenta;
  detalle?: string;
  aplicadoPor: VentaSnapshotActor;
  aplicadoAt: number;
  autorizadoPor?: VentaSnapshotActor;
  politicaVersion: number;
}

export interface VentaRedondeoSnapshot {
  schemaVersion: 1;
  monto: number;
  politicaId: string;
  politicaVersion: number;
  moneda: MonedaEmpresa;
  paso: number;
  direccion: "A_FAVOR_CLIENTE";
  aplicacion: "EFECTIVO_TOTAL" | "EFECTIVO_MIXTO";
}

/** Identidad y precio ofertado de una opción elegida, aun cuando sea gratuita. */
export interface VentaOfertaComercialSeleccionSnapshot {
  readonly grupoId: string;
  readonly opcionId: string;
  readonly grupoNombre: string;
  readonly opcionNombre: string;
  readonly cantidad: number;
  readonly precioExtraUnitario: Readonly<{
    minorUnits: number;
    currency: MonedaEmpresa;
  }>;
}

/** Hechos de la oferta congelados para que el servidor resuelva su perfil fiscal. */
export interface VentaOfertaComercialSnapshot {
  readonly schemaVersion: 1;
  readonly presentacionId: string;
  readonly productoRestauranteId?: string;
  readonly selecciones: readonly VentaOfertaComercialSeleccionSnapshot[];
}

export interface VentaSnapshotItem {
  id: string;
  presentacionId: string;
  /** Explicit commercial origin; the technical ID never determines this meaning. */
  origenProducto?: "NO_REGISTRADO";
  /** Decisión explícita congelada; `false` identifica servicios sin stock. */
  afectaInventario?: boolean;
  /** Snapshot de inventario; `cantidadVendida` continúa siendo cantidad comercial. */
  productoBaseId?: string;
  nombre: string;
  cantidadVendida: number;
  unidadBase?: string;
  factorConversionBase?: number;
  cantidadBase?: number;
  /**
   * Requerida si el item genera un movimiento de inventario. Solo puede faltar
   * en snapshots comerciales legacy o en items omitidos por la política.
   */
  versionConversion?: number;
  precioUnitario: number;
  total: number;
  imagenUrl?: string;
  unidadComercial?: string;
  montoModificado?: boolean;
  descuento?: number;
  ofertaComercial?: VentaOfertaComercialSnapshot;
}

/**
 * Recibo durable de la política de inventario aplicada al confirmar la venta.
 * La partición se congela antes de persistir la venta y nunca se recalcula al
 * aplicar o recuperar su movimiento físico.
 */
export interface VentaInventoryPlan {
  schema: typeof VENTA_INVENTORY_PLAN_SCHEMA;
  version: typeof VENTA_INVENTORY_PLAN_VERSION;
  resueltoAt: number;
  almacenId: string;
  /** Actor que confirmó la venta; nunca se sustituye por quien ejecuta un replay. */
  actor: ActorInventarioSnapshot;
  registrarMovimientoItemIds: string[];
  omitidosPorPoliticaItemIds: string[];
}

export interface IVentaSnapshot {
  id: string;
  type: typeof VENTA_SNAPSHOT_TYPE;
  ventaId: string;
  createdAt: number;
  items: VentaSnapshotItem[];
  subtotal: number;
  descuentoTotal?: number;
  descuentoVenta?: VentaDescuentoSnapshot;
  impuesto: number;
  montoRedondeo?: number;
  redondeoPago?: VentaRedondeoSnapshot;
  total: number;
  moneda?: MonedaEmpresa;
  codigoVenta?: string;
  /** Explicación de la venta congelada al construir el snapshot. */
  observaciones?: string;
  /** Copia de la elección confirmada en Venta; no consulta la política de la empresa. */
  fiscalDocumentSelection?: FiscalSaleDocumentSelection;
  decisionPoliticaPosV1?: PosPolicyDecision;
  procedencia?: ProcedenciaComercialEnum;
  cliente?: VentaSnapshotActor;
  beneficiario?: BeneficiarioCongelado;
  vendedor?: VentaSnapshotActor;
  /** Almacén físico elegido por la orquestación; no redefine el hecho comercial. */
  almacenOrigenId?: string;
  /** Plan de inventario congelado previo a persistir una venta confirmada. */
  planInventarioV2?: VentaInventoryPlan;
  /** Cobro confirmado al crear el snapshot; ausente en documentos históricos. */
  cobro?: VentaCobroSnapshot;
  /** Vencimiento comercial acordado para la venta a crédito, en YYYY-MM-DD. */
  creditDueOn?: string;
}

export interface VentaSnapshotBuildContext {
  id?: string;
  createdAt?: number | Date;
  items?: VentaSnapshotItem[];
  cliente?: VentaSnapshotActorSource;
  beneficiario?: BeneficiarioCongelado;
  vendedor?: VentaSnapshotActorSource;
  descuentoVenta?: VentaDescuentoSnapshot;
  redondeoPago?: VentaRedondeoSnapshot;
  moneda?: MonedaEmpresa;
  almacenOrigenId?: string;
  planInventarioV2?: VentaInventoryPlan;
  cobro?: VentaCobroSnapshot;
  creditDueOn?: string;
}

export interface VentaSnapshotCreateInput extends Omit<IVentaSnapshot, "type"> {
  type?: typeof VENTA_SNAPSHOT_TYPE;
}

export interface VentaSnapshotBuildResult {
  snapshot?: VentaSnapshot;
  error?: Error;
}

function roundMoney(value: number): number {
  return Math.round(value * 100) / 100;
}

function sumItemDiscounts(items?: Array<Partial<VentaSnapshotItem>>): number {
  return roundMoney(
    (items ?? []).reduce(
      (sum, item) => sum + Number(item.descuento ?? 0),
      0,
    ),
  );
}

function normalizeDate(value?: number | Date): number {
  if (value instanceof Date) {
    return value.getTime();
  }

  return typeof value === "number" ? value : Date.now();
}

function safeTrim(value?: string | null): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }

  const trimmed = value.trim();
  return trimmed ? trimmed : undefined;
}

function requireOpaqueId(value: unknown, field: string): string {
  if (typeof value !== "string" || value.length === 0) {
    throw new Error(`${field} es requerido`);
  }
  return value;
}

function freezeOfertaComercial(
  raw: unknown,
  itemPresentacionId: string,
): VentaOfertaComercialSnapshot {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("VentaSnapshotItem.ofertaComercial es inválida");
  }
  const oferta = raw as Partial<VentaOfertaComercialSnapshot>;
  if (oferta.schemaVersion !== 1) {
    throw new Error("VentaSnapshotItem.ofertaComercial.schemaVersion debe ser 1");
  }
  const presentacionId = requireOpaqueId(
    oferta.presentacionId,
    "VentaSnapshotItem.ofertaComercial.presentacionId",
  );
  if (presentacionId !== itemPresentacionId) {
    throw new Error(
      "VentaSnapshotItem.ofertaComercial.presentacionId debe coincidir con el item",
    );
  }
  const productoRestauranteId =
    oferta.productoRestauranteId === undefined
      ? undefined
      : requireOpaqueId(
          oferta.productoRestauranteId,
          "VentaSnapshotItem.ofertaComercial.productoRestauranteId",
        );
  if (!Array.isArray(oferta.selecciones)) {
    throw new Error("VentaSnapshotItem.ofertaComercial.selecciones debe ser un arreglo");
  }
  const selecciones = oferta.selecciones.map((rawSeleccion, index) => {
    if (!rawSeleccion || typeof rawSeleccion !== "object") {
      throw new Error(`VentaSnapshotItem.ofertaComercial.selecciones[${index}] es inválida`);
    }
    const seleccion = rawSeleccion as VentaOfertaComercialSeleccionSnapshot;
    const field = `VentaSnapshotItem.ofertaComercial.selecciones[${index}]`;
    const grupoId = requireOpaqueId(seleccion.grupoId, `${field}.grupoId`);
    const opcionId = requireOpaqueId(seleccion.opcionId, `${field}.opcionId`);
    const grupoNombre = safeTrim(seleccion.grupoNombre);
    const opcionNombre = safeTrim(seleccion.opcionNombre);
    if (!grupoNombre || !opcionNombre) {
      throw new Error(`${field} requiere nombres de grupo y opción`);
    }
    if (!Number.isSafeInteger(seleccion.cantidad) || seleccion.cantidad <= 0) {
      throw new Error(`${field}.cantidad debe ser entero seguro positivo`);
    }
    const precio = seleccion.precioExtraUnitario;
    if (
      !precio ||
      !Number.isSafeInteger(precio.minorUnits) ||
      precio.minorUnits < 0 ||
      (precio.currency !== "PEN" && precio.currency !== "USD")
    ) {
      throw new Error(`${field}.precioExtraUnitario es inválido`);
    }
    return Object.freeze({
      grupoId,
      opcionId,
      grupoNombre,
      opcionNombre,
      cantidad: seleccion.cantidad,
      precioExtraUnitario: Object.freeze({
        minorUnits: precio.minorUnits,
        currency: precio.currency,
      }),
    });
  });
  return Object.freeze({
    schemaVersion: 1,
    presentacionId,
    ...(productoRestauranteId !== undefined ? { productoRestauranteId } : {}),
    selecciones: Object.freeze(selecciones),
  });
}

function copyOfertaComercial(
  oferta: VentaOfertaComercialSnapshot,
): VentaOfertaComercialSnapshot {
  return {
    schemaVersion: oferta.schemaVersion,
    presentacionId: oferta.presentacionId,
    ...(oferta.productoRestauranteId !== undefined
      ? { productoRestauranteId: oferta.productoRestauranteId }
      : {}),
    selecciones: oferta.selecciones.map((seleccion) => ({
      ...seleccion,
      precioExtraUnitario: { ...seleccion.precioExtraUnitario },
    })),
  };
}

const normalizedIds = (values: unknown): string[] =>
  Array.isArray(values)
    ? values
        .map((value) => safeTrim(typeof value === "string" ? value : undefined))
        .filter((value): value is string => Boolean(value))
    : [];

export function validarVentaInventoryPlan(
  plan: Partial<VentaInventoryPlan> | null | undefined,
  items: ReadonlyArray<Partial<VentaSnapshotItem>>,
  almacenOrigenId?: string,
): { valida: boolean; errores: string[] } {
  const errores: string[] = [];
  if (!plan || typeof plan !== "object") {
    return {
      valida: false,
      errores: ["VentaSnapshot.planInventarioV2 es requerido"],
    };
  }

  if (plan.schema !== VENTA_INVENTORY_PLAN_SCHEMA) {
    errores.push(
      `VentaSnapshot.planInventarioV2.schema debe ser '${VENTA_INVENTORY_PLAN_SCHEMA}'`,
    );
  }
  if (plan.version !== VENTA_INVENTORY_PLAN_VERSION) {
    errores.push(
      `VentaSnapshot.planInventarioV2.version debe ser ${VENTA_INVENTORY_PLAN_VERSION}`,
    );
  }
  if (!Number.isInteger(plan.resueltoAt) || Number(plan.resueltoAt) <= 0) {
    errores.push(
      "VentaSnapshot.planInventarioV2.resueltoAt debe ser un timestamp positivo",
    );
  }

  const planAlmacenId = safeTrim(plan.almacenId);
  const snapshotAlmacenId = safeTrim(almacenOrigenId);
  if (!planAlmacenId) {
    errores.push("VentaSnapshot.planInventarioV2.almacenId es requerido");
  }
  if (!snapshotAlmacenId) {
    errores.push(
      "VentaSnapshot.almacenOrigenId es requerido cuando existe planInventarioV2",
    );
  } else if (planAlmacenId && planAlmacenId !== snapshotAlmacenId) {
    errores.push(
      "VentaSnapshot.planInventarioV2.almacenId debe coincidir con almacenOrigenId",
    );
  }

  const actor = plan.actor;
  if (!actor || typeof actor !== "object") {
    errores.push("VentaSnapshot.planInventarioV2.actor es requerido");
  } else {
    if (!safeTrim(actor.usuarioId)) {
      errores.push(
        "VentaSnapshot.planInventarioV2.actor.usuarioId es requerido",
      );
    }
    for (const [field, value] of [
      ["usuarioNombre", actor.usuarioNombre],
      ["dispositivoId", actor.dispositivoId],
      ["sesionId", actor.sesionId],
    ] as const) {
      if (value !== undefined && !safeTrim(value)) {
        errores.push(
          `VentaSnapshot.planInventarioV2.actor.${field} no puede estar vacío`,
        );
      }
    }
  }

  if (!Array.isArray(plan.registrarMovimientoItemIds)) {
    errores.push(
      "VentaSnapshot.planInventarioV2.registrarMovimientoItemIds debe ser un arreglo",
    );
  }
  if (!Array.isArray(plan.omitidosPorPoliticaItemIds)) {
    errores.push(
      "VentaSnapshot.planInventarioV2.omitidosPorPoliticaItemIds debe ser un arreglo",
    );
  }

  const registrarIds = normalizedIds(plan.registrarMovimientoItemIds);
  const omitidosIds = normalizedIds(plan.omitidosPorPoliticaItemIds);
  const itemIds = items.map((item) => safeTrim(item.id));
  if (itemIds.some((itemId) => !itemId)) {
    errores.push(
      "VentaSnapshot.planInventarioV2 no puede particionar items sin id",
    );
  }

  const uniqueItemIds = new Set(itemIds.filter((id): id is string => Boolean(id)));
  if (uniqueItemIds.size !== itemIds.length) {
    errores.push(
      "VentaSnapshot.planInventarioV2 requiere ids de item únicos",
    );
  }
  if (new Set(registrarIds).size !== registrarIds.length) {
    errores.push(
      "VentaSnapshot.planInventarioV2.registrarMovimientoItemIds contiene duplicados",
    );
  }
  if (new Set(omitidosIds).size !== omitidosIds.length) {
    errores.push(
      "VentaSnapshot.planInventarioV2.omitidosPorPoliticaItemIds contiene duplicados",
    );
  }

  const registrarSet = new Set(registrarIds);
  const omitidosSet = new Set(omitidosIds);
  registrarIds.forEach((id) => {
    if (omitidosSet.has(id)) {
      errores.push(
        `VentaSnapshot.planInventarioV2 contiene el item '${id}' en ambas particiones`,
      );
    }
  });
  [...registrarIds, ...omitidosIds].forEach((id) => {
    if (!uniqueItemIds.has(id)) {
      errores.push(
        `VentaSnapshot.planInventarioV2 referencia el item inexistente '${id}'`,
      );
    }
  });
  uniqueItemIds.forEach((id) => {
    if (!registrarSet.has(id) && !omitidosSet.has(id)) {
      errores.push(
        `VentaSnapshot.planInventarioV2 no clasificó el item '${id}'`,
      );
    }
  });

  items.forEach((item, index) => {
    const itemId = safeTrim(item.id);
    if (item.afectaInventario === false) {
      if (itemId && registrarSet.has(itemId)) {
        errores.push(
          `VentaSnapshot.items[${index}] no inventariable no puede registrar movimiento`,
        );
      }
      if (
        item.productoBaseId !== undefined ||
        item.unidadBase !== undefined ||
        item.factorConversionBase !== undefined ||
        item.cantidadBase !== undefined ||
        item.versionConversion !== undefined
      ) {
        errores.push(
          `VentaSnapshot.items[${index}] no inventariable no debe contener conversión física`,
        );
      }
      return;
    }
    if (!itemId || !registrarSet.has(itemId)) return;
    if (!safeTrim(item.productoBaseId)) {
      errores.push(
        `VentaSnapshot.items[${index}].productoBaseId es requerido por planInventarioV2`,
      );
    }
    const factorConversionBase = Number(item.factorConversionBase);
    const cantidadBase = Number(item.cantidadBase);
    const versionConversion = item.versionConversion;
    if (!safeTrim(item.unidadBase)) {
      errores.push(
        `VentaSnapshot.items[${index}].unidadBase es requerida para movimiento planificado`,
      );
    }
    if (
      !Number.isFinite(factorConversionBase) ||
      factorConversionBase <= 0
    ) {
      errores.push(
        `VentaSnapshot.items[${index}].factorConversionBase es requerido para movimiento planificado`,
      );
    }
    if (!Number.isFinite(cantidadBase) || cantidadBase <= 0) {
      errores.push(
        `VentaSnapshot.items[${index}].cantidadBase es requerida para movimiento planificado`,
      );
    }
    if (
      !Number.isSafeInteger(versionConversion) ||
      Number(versionConversion) < 1
    ) {
      errores.push(
        `VentaSnapshot.items[${index}].versionConversion es requerida para movimiento planificado y debe ser entero seguro positivo`,
      );
    }
  });

  return { valida: errores.length === 0, errores };
}

function buildActor(id?: string | null, nombre?: string): VentaSnapshotActor | undefined {
  const cleanNombre = safeTrim(nombre);
  const cleanId = typeof id === "string" && id.length > 0 ? id : null;

  if (!cleanNombre && cleanId === null) {
    return undefined;
  }

  return {
    id: cleanId,
    nombre: cleanNombre ?? cleanId ?? "sin_nombre_visible",
  };
}

function isCliente(source: VentaSnapshotActorSource): source is Cliente {
  return Boolean(
    source &&
      typeof source === "object" &&
      "tipoEntidad" in source &&
      source.tipoEntidad === "Cliente",
  );
}

function isUsuario(source: VentaSnapshotActorSource): source is IUsuario {
  return Boolean(
    source &&
      typeof source === "object" &&
      "username" in source &&
      "roles" in source &&
      "passwordHash" in source,
  );
}

export function buildVentaSnapshotId(ventaId: string): string {
  const cleanVentaId = safeTrim(ventaId);
  if (!cleanVentaId) {
    throw new Error("ventaId es requerido para construir VentaSnapshot.id");
  }

  return `${cleanVentaId}:snapshot`;
}

export function mapVentaSnapshotActor(
  source: VentaSnapshotActorSource,
): VentaSnapshotActor | undefined {
  if (!source) {
    return undefined;
  }

  if (isCliente(source)) {
    const nombreCompleto = [source.nombres, source.apellidos].filter(Boolean).join(" ");
    return buildActor(source.id, nombreCompleto || source.pseudonimo);
  }

  if ("razonSocial" in source) {
    return buildActor(
      typeof source.id === "string" ? source.id : undefined,
      source.nombreComercial || source.razonSocial,
    );
  }

  if (isUsuario(source)) {
    return buildActor(source.id, source.username || source.email);
  }

  if ("nombre" in source) {
    return buildActor(
      typeof source.id === "string" ? source.id : undefined,
      source.nombre,
    );
  }

  if ("nombres" in source) {
    const nombreCompleto = [source.nombres, source.apellidos].filter(Boolean).join(" ");
    return buildActor(
      typeof source.id === "string" ? source.id : undefined,
      nombreCompleto || source.nombres,
    );
  }

  if ("username" in source) {
    return buildActor(
      typeof source.id === "string" ? source.id : undefined,
      source.username || source.email,
    );
  }

  return undefined;
}

export function isVentaSnapshotImmutableState(
  estado: string | undefined,
): boolean {
  return estado === VentaState.CONFIRMADA || estado === VentaState.ANULADA;
}

export class VentaSnapshot implements IVentaSnapshot {
  public readonly id: string;
  public readonly type: typeof VENTA_SNAPSHOT_TYPE;
  public readonly ventaId: string;
  public readonly createdAt: number;
  public readonly items: VentaSnapshotItem[];
  public readonly subtotal: number;
  public readonly descuentoTotal?: number;
  public readonly descuentoVenta?: VentaDescuentoSnapshot;
  public readonly impuesto: number;
  public readonly montoRedondeo?: number;
  public readonly redondeoPago?: VentaRedondeoSnapshot;
  public readonly total: number;
  public readonly moneda?: MonedaEmpresa;
  public readonly codigoVenta?: string;
  public readonly observaciones?: string;
  public readonly fiscalDocumentSelection?: FiscalSaleDocumentSelection;
  public readonly decisionPoliticaPosV1?: PosPolicyDecision;
  public readonly procedencia?: ProcedenciaComercialEnum;
  public readonly cliente?: VentaSnapshotActor;
  public readonly beneficiario?: BeneficiarioCongelado;
  public readonly vendedor?: VentaSnapshotActor;
  public readonly almacenOrigenId?: string;
  public readonly planInventarioV2?: VentaInventoryPlan;
  public readonly cobro?: VentaCobroSnapshot;
  public readonly creditDueOn?: string;

  constructor(data: VentaSnapshotCreateInput) {
    if (data.cobro !== undefined) {
      const validation = validarVentaCobro(data.cobro, data.total);
      if (!validation.valida) throw new Error(validation.errores.join("; "));
      const cobro = copiarVentaCobro(data.cobro);
      this.cobro = Object.freeze({
        ...cobro,
        pagosDigitales: Object.freeze(cobro.pagosDigitales.map((digital) => Object.freeze({ ...digital }))),
        devoluciones: Object.freeze(cobro.devoluciones.map((refund) => Object.freeze({ ...refund }))),
      });
    }
    this.id = data.id;
    this.type = data.type ?? VENTA_SNAPSHOT_TYPE;
    this.ventaId = data.ventaId;
    this.createdAt = normalizeDate(data.createdAt);
    this.items = Object.freeze(
      data.items.map((item) => {
        const { ofertaComercial, ...rest } = item;
        const normalizedItem: VentaSnapshotItem = {
          ...rest,
          afectaInventario:
            typeof item.afectaInventario === "boolean"
              ? item.afectaInventario
              : undefined,
          nombre: safeTrim(item.nombre) ?? item.presentacionId,
          productoBaseId: safeTrim(item.productoBaseId),
          imagenUrl: safeTrim(item.imagenUrl),
          unidadComercial: safeTrim(item.unidadComercial),
          cantidadVendida: Number(item.cantidadVendida ?? 0),
          unidadBase: safeTrim(item.unidadBase),
          factorConversionBase:
            typeof item.factorConversionBase === "number"
              ? Number(item.factorConversionBase)
              : undefined,
          cantidadBase:
            typeof item.cantidadBase === "number"
              ? Number(item.cantidadBase)
              : undefined,
          versionConversion:
            typeof item.versionConversion === "number"
              ? Number(item.versionConversion)
              : undefined,
          precioUnitario: roundMoney(Number(item.precioUnitario ?? 0)),
          total: roundMoney(Number(item.total ?? 0)),
          montoModificado:
            typeof item.montoModificado === "boolean" ? item.montoModificado : undefined,
          descuento:
            typeof item.descuento === "number"
              ? roundMoney(Number(item.descuento))
              : undefined,
          ...(ofertaComercial !== undefined
            ? { ofertaComercial: freezeOfertaComercial(ofertaComercial, item.presentacionId) }
            : {}),
        };
        return ofertaComercial !== undefined
          ? Object.freeze(normalizedItem)
          : normalizedItem;
      }),
    ) as VentaSnapshotItem[];
    this.subtotal = roundMoney(Number(data.subtotal ?? 0));
    this.descuentoTotal =
      data.descuentoTotal === undefined
        ? undefined
        : roundMoney(Number(data.descuentoTotal ?? 0));
    this.descuentoVenta = data.descuentoVenta
      ? Object.freeze({
          ...data.descuentoVenta,
          monto: roundMoney(Number(data.descuentoVenta.monto ?? 0)),
          detalle: safeTrim(data.descuentoVenta.detalle),
          aplicadoPor: Object.freeze({ ...data.descuentoVenta.aplicadoPor }),
          autorizadoPor: data.descuentoVenta.autorizadoPor
            ? Object.freeze({ ...data.descuentoVenta.autorizadoPor })
            : undefined,
        })
      : undefined;
    this.impuesto = roundMoney(Number(data.impuesto ?? 0));
    this.montoRedondeo =
      data.montoRedondeo === undefined
        ? undefined
        : roundMoney(Number(data.montoRedondeo ?? 0));
    this.redondeoPago = data.redondeoPago
      ? Object.freeze({
          ...data.redondeoPago,
          monto: roundMoney(Number(data.redondeoPago.monto ?? 0)),
          paso: roundMoney(Number(data.redondeoPago.paso ?? 0)),
          politicaId: safeTrim(data.redondeoPago.politicaId) ?? "",
        })
      : undefined;
    this.total = roundMoney(Number(data.total ?? 0));
    this.moneda = data.moneda;
    this.codigoVenta = safeTrim(data.codigoVenta);
    this.observaciones = data.observaciones;
    this.creditDueOn = data.creditDueOn;
    this.decisionPoliticaPosV1 = data.decisionPoliticaPosV1 === undefined ? undefined : copyPosPolicyDecision(data.decisionPoliticaPosV1, data.fiscalDocumentSelection);
    this.fiscalDocumentSelection = data.fiscalDocumentSelection === undefined
      ? undefined : copyFiscalSaleDocumentSelection(data.fiscalDocumentSelection);
    this.procedencia = normalizarProcedenciaComercial(data.procedencia);
    this.cliente = data.cliente ? { ...data.cliente } : undefined;
    this.beneficiario = data.beneficiario
      ? Object.freeze({ ...data.beneficiario })
      : undefined;
    this.vendedor = data.vendedor ? { ...data.vendedor } : undefined;
    this.almacenOrigenId = safeTrim(data.almacenOrigenId);
    this.planInventarioV2 = data.planInventarioV2
      ? (Object.freeze({
          schema: data.planInventarioV2.schema,
          version: data.planInventarioV2.version,
          resueltoAt: Number(data.planInventarioV2.resueltoAt),
          almacenId: safeTrim(data.planInventarioV2.almacenId) ?? "",
          actor: Object.freeze({
            usuarioId: safeTrim(data.planInventarioV2.actor?.usuarioId) ?? "",
            ...(safeTrim(data.planInventarioV2.actor?.usuarioNombre)
              ? { usuarioNombre: safeTrim(data.planInventarioV2.actor?.usuarioNombre) }
              : {}),
            ...(safeTrim(data.planInventarioV2.actor?.dispositivoId)
              ? { dispositivoId: safeTrim(data.planInventarioV2.actor?.dispositivoId) }
              : {}),
            ...(safeTrim(data.planInventarioV2.actor?.sesionId)
              ? { sesionId: safeTrim(data.planInventarioV2.actor?.sesionId) }
              : {}),
          }),
          registrarMovimientoItemIds: Object.freeze(
            normalizedIds(data.planInventarioV2.registrarMovimientoItemIds),
          ) as string[],
          omitidosPorPoliticaItemIds: Object.freeze(
            normalizedIds(data.planInventarioV2.omitidosPorPoliticaItemIds),
          ) as string[],
        }) as VentaInventoryPlan)
      : undefined;

    const validation = VentaSnapshot.validar(this.toJSON());
    if (!validation.valida) {
      throw new Error(validation.errores.join("; "));
    }
  }

  toJSON(): IVentaSnapshot {
    return {
      id: this.id,
      type: this.type,
      ventaId: this.ventaId,
      createdAt: this.createdAt,
      items: this.items.map((item) => {
        const { ofertaComercial, ...rest } = item;
        return {
          ...rest,
          ...(ofertaComercial
            ? { ofertaComercial: copyOfertaComercial(ofertaComercial) }
            : {}),
        };
      }),
      subtotal: this.subtotal,
      descuentoTotal: this.descuentoTotal,
      descuentoVenta: this.descuentoVenta
        ? {
            ...this.descuentoVenta,
            aplicadoPor: { ...this.descuentoVenta.aplicadoPor },
            autorizadoPor: this.descuentoVenta.autorizadoPor
              ? { ...this.descuentoVenta.autorizadoPor }
              : undefined,
          }
        : undefined,
      impuesto: this.impuesto,
      montoRedondeo: this.montoRedondeo,
      redondeoPago: this.redondeoPago
        ? { ...this.redondeoPago }
        : undefined,
      total: this.total,
      moneda: this.moneda,
      codigoVenta: this.codigoVenta,
      observaciones: this.observaciones,
      ...(this.creditDueOn !== undefined ? { creditDueOn: this.creditDueOn } : {}),
      ...(this.decisionPoliticaPosV1 ? { decisionPoliticaPosV1: copyPosPolicyDecision(this.decisionPoliticaPosV1) } : {}),
      ...(this.fiscalDocumentSelection ? { fiscalDocumentSelection: copyFiscalSaleDocumentSelection(this.fiscalDocumentSelection) } : {}),
      procedencia: this.procedencia,
      cliente: this.cliente ? { ...this.cliente } : undefined,
      beneficiario: this.beneficiario ? { ...this.beneficiario } : undefined,
      vendedor: this.vendedor ? { ...this.vendedor } : undefined,
      cobro: this.cobro ? copiarVentaCobro(this.cobro) : undefined,
      almacenOrigenId: this.almacenOrigenId,
      planInventarioV2: this.planInventarioV2
          ? {
            ...this.planInventarioV2,
            actor: { ...this.planInventarioV2.actor },
            registrarMovimientoItemIds: [
              ...this.planInventarioV2.registrarMovimientoItemIds,
            ],
            omitidosPorPoliticaItemIds: [
              ...this.planInventarioV2.omitidosPorPoliticaItemIds,
            ],
          }
        : undefined,
    };
  }

  static fromJSON(snapshot: IVentaSnapshot): VentaSnapshot {
    return new VentaSnapshot(snapshot);
  }

  static fromVenta(
    venta: IVenta,
    context: VentaSnapshotBuildContext = {},
  ): VentaSnapshot {
    const items = context.items;
    if (!items) {
      throw new Error(
        "VentaSnapshotBuildContext.items es requerido porque Venta.items solo contiene el conteo",
      );
    }
    if (items.length !== venta.items) {
      throw new Error(
        "Venta.items debe coincidir con la cantidad de VentaSnapshot.items",
      );
    }
    if (
      Boolean(venta.beneficiario) !== Boolean(context.beneficiario) ||
      (venta.beneficiario &&
        (venta.beneficiario.vinculoId !== context.beneficiario?.vinculoId ||
          venta.beneficiario.personaId !== context.beneficiario?.personaId))
    ) {
      throw new Error("VentaSnapshot.beneficiario debe coincidir con la Venta");
    }
    const descuentoTotal =
      typeof venta.descuentoTotal === "number"
        ? roundMoney(venta.descuentoTotal)
        : sumItemDiscounts(items);

    return new VentaSnapshot({
      id: safeTrim(context.id) ?? buildVentaSnapshotId(venta.id),
      ventaId: venta.id,
      createdAt: normalizeDate(context.createdAt ?? venta.createdAt ?? Date.now()),
      items,
      subtotal: venta.subtotal,
      descuentoTotal,
      descuentoVenta: context.descuentoVenta,
      impuesto: venta.impuesto,
      montoRedondeo:
        typeof venta.montoRedondeo === "number"
          ? roundMoney(Number(venta.montoRedondeo))
          : undefined,
      redondeoPago: context.redondeoPago,
      total: venta.total,
      moneda: context.moneda ?? venta.moneda,
      codigoVenta: venta.codigoVenta,
      observaciones: venta.observaciones,
      decisionPoliticaPosV1: venta.decisionPoliticaPosV1,
      fiscalDocumentSelection: venta.fiscalDocumentSelection,
      procedencia: venta.procedencia,
      cliente: mapVentaSnapshotActor(context.cliente),
      beneficiario: context.beneficiario,
      vendedor: mapVentaSnapshotActor(context.vendedor),
      almacenOrigenId: safeTrim(context.almacenOrigenId),
      planInventarioV2: context.planInventarioV2,
      cobro: context.cobro,
      creditDueOn: venta.condicionPago === CondicionPagoVenta.CREDITO ? context.creditDueOn : undefined,
    });
  }

  static tryFromVenta(
    venta: IVenta,
    context: VentaSnapshotBuildContext = {},
  ): VentaSnapshotBuildResult {
    try {
      return { snapshot: VentaSnapshot.fromVenta(venta, context) };
    } catch (error) {
      return {
        error: error instanceof Error ? error : new Error(String(error)),
      };
    }
  }

  static validar(
    data: Partial<IVentaSnapshot>,
  ): { valida: boolean; errores: string[] } {
    const errores: string[] = [];

    if (data.creditDueOn !== undefined) {
      const day = data.creditDueOn;
      const date = typeof day === "string" && /^\d{4}-\d{2}-\d{2}$/.test(day)
        ? new Date(`${day}T00:00:00.000Z`) : null;
      if (!date || !Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== day)
        errores.push("VentaSnapshot.creditDueOn debe ser una fecha civil YYYY-MM-DD");
    }

    if (data.fiscalDocumentSelection !== undefined) {
      try { assertFiscalSaleDocumentSelection(data.fiscalDocumentSelection); }
      catch { errores.push("VentaSnapshot.fiscalDocumentSelection inválida"); }
    }

    if (data.observaciones !== undefined && typeof data.observaciones !== "string") {
      errores.push("VentaSnapshot.observaciones debe ser texto");
    }

    if (data.cobro !== undefined) {
      errores.push(...validarVentaCobro(data.cobro, data.total).errores);
    }

    if (!safeTrim(data.id)) {
      errores.push("VentaSnapshot.id es requerido");
    }

    if (data.type !== VENTA_SNAPSHOT_TYPE) {
      errores.push(`VentaSnapshot.type debe ser '${VENTA_SNAPSHOT_TYPE}'`);
    }

    if (!safeTrim(data.ventaId)) {
      errores.push("VentaSnapshot.ventaId es requerido");
    }

    if (!Array.isArray(data.items) || data.items.length === 0) {
      errores.push("VentaSnapshot.items debe tener al menos un elemento");
    }

    if (Number(data.subtotal ?? 0) < 0) {
      errores.push("VentaSnapshot.subtotal no puede ser negativo");
    }

    if (Number(data.descuentoTotal ?? sumItemDiscounts(data.items)) < 0) {
      errores.push("VentaSnapshot.descuentoTotal no puede ser negativo");
    }

    if (Number(data.impuesto ?? 0) < 0) {
      errores.push("VentaSnapshot.impuesto no puede ser negativo");
    }

    if (Number(data.total ?? 0) < 0) {
      errores.push("VentaSnapshot.total no puede ser negativo");
    }

    const descuentoTotal = roundMoney(
      Number(data.descuentoTotal ?? sumItemDiscounts(data.items)),
    );
    const montoRedondeo = roundMoney(Number(data.montoRedondeo ?? 0));
    if (
      roundMoney(
        Number(data.subtotal ?? 0) - descuentoTotal + Number(data.impuesto ?? 0) + montoRedondeo,
      ) !==
      roundMoney(Number(data.total ?? 0))
    ) {
      errores.push(
        "VentaSnapshot.total debe ser consistente con subtotal - descuentoTotal + impuesto + montoRedondeo",
      );
    }

    if (data.moneda !== undefined && data.moneda !== "PEN" && data.moneda !== "USD") {
      errores.push("VentaSnapshot.moneda inválida");
    }
    errores.push(...validarBeneficiarioEnVenta(data.beneficiario));
    if (data.beneficiario && !safeTrim(data.beneficiario.nombre)) {
      errores.push("VentaSnapshot.beneficiario.nombre es requerido");
    }

    if (data.descuentoVenta !== undefined) {
      const descuento = data.descuentoVenta;
      const itemDiscounts = sumItemDiscounts(data.items);
      if (descuento.schemaVersion !== 1) {
        errores.push("VentaSnapshot.descuentoVenta.schemaVersion debe ser 1");
      }
      if (!Number.isFinite(descuento.monto) || descuento.monto <= 0) {
        errores.push("VentaSnapshot.descuentoVenta.monto debe ser positivo");
      }
      if (!MOTIVOS_DESCUENTO_VENTA.includes(descuento.motivo)) {
        errores.push("VentaSnapshot.descuentoVenta.motivo es inválido");
      }
      if (descuento.motivo === "OTRO" && !safeTrim(descuento.detalle)) {
        errores.push("VentaSnapshot.descuentoVenta.detalle es requerido para OTRO");
      }
      if (!safeTrim(descuento.aplicadoPor?.nombre)) {
        errores.push("VentaSnapshot.descuentoVenta.aplicadoPor es requerido");
      }
      if (!Number.isFinite(descuento.aplicadoAt) || descuento.aplicadoAt <= 0) {
        errores.push("VentaSnapshot.descuentoVenta.aplicadoAt debe ser positivo");
      }
      if (!Number.isSafeInteger(descuento.politicaVersion) || descuento.politicaVersion < 1) {
        errores.push("VentaSnapshot.descuentoVenta.politicaVersion es inválida");
      }
      if (
        descuento.autorizadoPor !== undefined &&
        !safeTrim(descuento.autorizadoPor.nombre)
      ) {
        errores.push("VentaSnapshot.descuentoVenta.autorizadoPor es inválido");
      }
      if (roundMoney(itemDiscounts + Number(descuento.monto ?? 0)) !== descuentoTotal) {
        errores.push(
          "VentaSnapshot.descuentoTotal debe sumar descuentos de items y descuentoVenta",
        );
      }
    }

    if (data.redondeoPago !== undefined) {
      const redondeo = data.redondeoPago;
      const montoRedondeo = roundMoney(Number(data.montoRedondeo ?? 0));
      if (redondeo.schemaVersion !== 1) {
        errores.push("VentaSnapshot.redondeoPago.schemaVersion debe ser 1");
      }
      if (!safeTrim(redondeo.politicaId)) {
        errores.push("VentaSnapshot.redondeoPago.politicaId es requerido");
      }
      if (!Number.isSafeInteger(redondeo.politicaVersion) || redondeo.politicaVersion < 1) {
        errores.push("VentaSnapshot.redondeoPago.politicaVersion es inválida");
      }
      if (!Number.isFinite(redondeo.paso) || redondeo.paso <= 0) {
        errores.push("VentaSnapshot.redondeoPago.paso debe ser positivo");
      }
      if (redondeo.monto > 0) {
        errores.push("VentaSnapshot.redondeoPago.monto no puede favorecer al comercio");
      }
      if (roundMoney(redondeo.monto) !== montoRedondeo) {
        errores.push("VentaSnapshot.redondeoPago.monto debe coincidir con montoRedondeo");
      }
      if (redondeo.moneda !== "PEN" && redondeo.moneda !== "USD") {
        errores.push("VentaSnapshot.redondeoPago.moneda es inválida");
      }
      if (data.moneda !== undefined && redondeo.moneda !== data.moneda) {
        errores.push("VentaSnapshot.redondeoPago.moneda debe coincidir con la venta");
      }
      if (redondeo.direccion !== "A_FAVOR_CLIENTE") {
        errores.push("VentaSnapshot.redondeoPago.direccion es inválida");
      }
      if (redondeo.aplicacion !== "EFECTIVO_TOTAL" && redondeo.aplicacion !== "EFECTIVO_MIXTO") {
        errores.push("VentaSnapshot.redondeoPago.aplicacion es inválida");
      }
      const pasoCentavos = Math.round(redondeo.paso * 100);
      const ajusteCentavos = Math.round(redondeo.monto * 100);
      if (pasoCentavos > 0 && ajusteCentavos <= -pasoCentavos) {
        errores.push("VentaSnapshot.redondeoPago.monto excede el paso configurado");
      }
    }

    data.items?.forEach((item, index) => {
      if (!safeTrim(item.id)) {
        errores.push(`VentaSnapshot.items[${index}].id es requerido`);
      }

      if (!safeTrim(item.presentacionId)) {
        errores.push(
          `VentaSnapshot.items[${index}].presentacionId es requerido`,
        );
      }

      if (!safeTrim(item.nombre)) {
        errores.push(`VentaSnapshot.items[${index}].nombre es requerido`);
      }

      if (item.ofertaComercial !== undefined) {
        try {
          freezeOfertaComercial(item.ofertaComercial, item.presentacionId);
        } catch (error) {
          errores.push(error instanceof Error ? error.message : String(error));
        }
      }

      if (
        item.afectaInventario !== undefined &&
        typeof item.afectaInventario !== "boolean"
      ) {
        errores.push(
          `VentaSnapshot.items[${index}].afectaInventario debe ser booleano`,
        );
      }

      if (item.origenProducto !== undefined &&
          (item.origenProducto !== "NO_REGISTRADO" || item.afectaInventario !== false)) {
        errores.push(`VentaSnapshot.items[${index}].origenProducto no registrado requiere exclusión explícita de inventario`);
      }

      if (
        item.afectaInventario === false &&
        (item.productoBaseId !== undefined ||
          item.unidadBase !== undefined ||
          item.factorConversionBase !== undefined ||
          item.cantidadBase !== undefined ||
          item.versionConversion !== undefined)
      ) {
        errores.push(
          `VentaSnapshot.items[${index}] no inventariable no debe contener conversión física`,
        );
      }

      if (Number(item.cantidadVendida ?? 0) <= 0) {
        errores.push(
          `VentaSnapshot.items[${index}].cantidadVendida debe ser mayor a 0`,
        );
      }

      if (
        item.factorConversionBase !== undefined &&
        (!Number.isFinite(item.factorConversionBase) ||
          item.factorConversionBase <= 0)
      ) {
        errores.push(
          `VentaSnapshot.items[${index}].factorConversionBase debe ser mayor a 0`,
        );
      }

      if (
        item.cantidadBase !== undefined &&
        (!Number.isFinite(item.cantidadBase) || item.cantidadBase <= 0)
      ) {
        errores.push(
          `VentaSnapshot.items[${index}].cantidadBase debe ser mayor a 0`,
        );
      }

      if (
        item.versionConversion !== undefined &&
        (!Number.isSafeInteger(item.versionConversion) ||
          item.versionConversion < 1)
      ) {
        errores.push(
          `VentaSnapshot.items[${index}].versionConversion debe ser entero seguro positivo`,
        );
      }

      if (
        item.factorConversionBase !== undefined &&
        item.cantidadBase !== undefined
      ) {
        const cantidadBaseEsperada =
          Math.round(
            Number(item.cantidadVendida ?? 0) *
              item.factorConversionBase *
              1_000_000,
          ) / 1_000_000;
        if (Math.abs(cantidadBaseEsperada - item.cantidadBase) > 0.000001) {
          errores.push(
            `VentaSnapshot.items[${index}].cantidadBase es inconsistente con cantidadVendida y factorConversionBase`,
          );
        }
      }

      if (Number(item.precioUnitario ?? 0) < 0) {
        errores.push(
          `VentaSnapshot.items[${index}].precioUnitario no puede ser negativo`,
        );
      }

      if (Number(item.total ?? 0) < 0) {
        errores.push(`VentaSnapshot.items[${index}].total no puede ser negativo`);
      }

      if (Number(item.descuento ?? 0) < 0) {
        errores.push(
          `VentaSnapshot.items[${index}].descuento no puede ser negativo`,
        );
      }

      if (
        item.montoModificado !== undefined &&
        typeof item.montoModificado !== "boolean"
      ) {
        errores.push(
          `VentaSnapshot.items[${index}].montoModificado debe ser booleano`,
        );
      }
    });

    if (data.planInventarioV2 !== undefined) {
      errores.push(
        ...validarVentaInventoryPlan(
          data.planInventarioV2,
          data.items ?? [],
          data.almacenOrigenId,
        ).errores,
      );

    }

    return {
      valida: errores.length === 0,
      errores,
    };
  }
}
