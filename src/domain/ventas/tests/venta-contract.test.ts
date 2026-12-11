import assert from "node:assert/strict";
import test from "node:test";

import { CategoriaCliente, Cliente } from "../../personas/contracts/persons.contract";
import {
  autorizaBeneficiario,
  validarVinculoBeneficiario,
  type VinculoBeneficiario,
} from "../../personas/contracts/beneficiario.contract";
import { IUsuario } from "../../personas/contracts/usuario.contract";
import {
  Evidencia,
  FormatoArchivoEnum,
  TipoEvidenciaEnum,
} from "../../shared/kernel/evidencias.contract";
import {
  CondicionPagoVenta,
  esProcedenciaComercial,
  normalizarProcedenciaComercial,
  PedidoProcedenciaEnum,
  ProcedenciaComercialEnum,
  VentaState,
} from "../../shared/kernel/enums";
import {
  CarritoVenta,
  ICarritoVenta,
  ProcedenciaVenta,
} from "../entities/CarritoVenta";
import { Venta, VentaCreateInput } from "../entities/Venta";
import {
  isVentaSnapshotImmutableState,
  MOTIVOS_DESCUENTO_VENTA,
  VENTA_INVENTORY_PLAN_SCHEMA,
  VENTA_INVENTORY_PLAN_VERSION,
  VentaSnapshot,
  VentaSnapshotItem,
} from "../entities/VentaSnapshot";

function buildSnapshotItem(
  overrides: Partial<VentaSnapshotItem> = {},
): VentaSnapshotItem {
  return {
    id: "item_001",
    presentacionId: "pres_001",
    nombre: "Producto test",
    cantidadVendida: 2,
    precioUnitario: 5,
    total: 10,
    ...overrides,
  };
}

function buildVentaInput(
  overrides: Partial<VentaCreateInput> = {},
): VentaCreateInput {
  return {
    id: "venta_test_001",
    nombre: "Venta test",
    type: "venta",
    estado: VentaState.CONFIRMADA,
    condicionPago: CondicionPagoVenta.CONTADO,
    items: 1,
    snapshotItems: [buildSnapshotItem()],
    subtotal: 10,
    impuesto: 0,
    total: 10,
    procedencia: ProcedenciaVenta.Tienda,
    ...overrides,
  };
}

test("la explicación opcional sobrevive el transporte de venta y snapshot sin cambiar el texto", () => {
  const observaciones = "Se entrega mañana.\nEl cliente solicitó cajas pequeñas.";
  const venta = new Venta(buildVentaInput({ observaciones }));
  const persistedVenta = JSON.parse(JSON.stringify(venta.toJSON())) as VentaCreateInput;
  const restoredVenta = new Venta(persistedVenta);
  const snapshot = venta.toVentaSnapshot();
  const restoredSnapshot = VentaSnapshot.fromJSON(JSON.parse(JSON.stringify(snapshot)));

  assert.equal(restoredVenta.toJSON().observaciones, observaciones);
  assert.equal(snapshot.observaciones, observaciones);
  assert.equal(restoredSnapshot.toJSON().observaciones, observaciones);
  assert.equal(restoredVenta.total, 10);
  assert.equal(restoredSnapshot.total, 10);
});

test("las ventas y snapshots históricos siguen siendo válidos sin explicación", () => {
  const venta = new Venta(buildVentaInput());
  const snapshot = VentaSnapshot.fromJSON(venta.toVentaSnapshot());

  assert.equal(venta.observaciones, undefined);
  assert.equal(snapshot.observaciones, undefined);
  assert.equal(Object.prototype.hasOwnProperty.call(JSON.parse(JSON.stringify(venta)), "observaciones"), false);
  assert.equal(Object.prototype.hasOwnProperty.call(JSON.parse(JSON.stringify(snapshot)), "observaciones"), false);
});

test("la explicación de venta y snapshot rechaza valores que no sean texto", () => {
  const snapshot = new Venta(buildVentaInput()).toVentaSnapshot();
  for (const invalid of [null, 42, { texto: "nota" }]) {
    const observaciones = invalid as unknown as string;
    assert.throws(() => new Venta(buildVentaInput({ observaciones })), /observaciones debe ser texto/);
    assert.throws(() => VentaSnapshot.fromJSON({ ...snapshot, observaciones }), /observaciones debe ser texto/);
  }
});

test("una evidencia de venta puede conservar audio y su MIME concreto en metadata", () => {
  const evidencia: Evidencia = {
    _id: "opaque-evidence-A7",
    type: "evidencia",
    tipo: TipoEvidenciaEnum.OTRO,
    formato: FormatoArchivoEnum.AUDIO,
    nombreArchivo: "explicacion.m4a",
    url: "https://example.test/explicacion.m4a",
    entidadReferencia: "VENTA",
    referenciaId: "opaque-sale-B8",
    metadata: { mimeType: "audio/mp4" },
    subidoPorUsuarioId: "opaque-user-C9",
    fechaSubida: "2026-10-18T15:00:00.000Z",
    createdAt: new Date("2026-10-18T15:00:00.000Z"),
    updatedAt: new Date("2026-10-18T15:00:00.000Z"),
  };
  const transported = JSON.parse(JSON.stringify(evidencia)) as Evidencia;

  assert.equal(transported.formato, "AUDIO");
  assert.equal(transported.metadata?.mimeType, "audio/mp4");
  assert.equal(transported.referenciaId, "opaque-sale-B8");
});

test("un vínculo activo autoriza únicamente al cliente y persona contractuales", () => {
  const vinculo: VinculoBeneficiario = {
    id: "opaque-link-A7",
    clienteId: "opaque-payer-B8",
    personaId: "opaque-receiver-C9",
    estado: "ACTIVO",
    revision: 1,
    createdAt: 1,
    updatedAt: 1,
  };
  assert.deepEqual(validarVinculoBeneficiario(vinculo), []);
  assert.equal(
    autorizaBeneficiario(vinculo, "opaque-payer-B8", {
      vinculoId: "opaque-link-A7",
      personaId: "opaque-receiver-C9",
    }),
    true,
  );
  assert.equal(
    autorizaBeneficiario(vinculo, "otro-pagador", {
      vinculoId: "opaque-link-A7",
      personaId: "opaque-receiver-C9",
    }),
    false,
  );
  assert.equal(
    autorizaBeneficiario({ ...vinculo, estado: "INACTIVO" }, vinculo.clienteId, {
      vinculoId: vinculo.id,
      personaId: vinculo.personaId,
    }),
    false,
  );
});

test("la venta y el snapshot congelan el beneficiario sin cambiar el pagador", () => {
  const beneficiario = {
    vinculoId: "opaque-link-A7",
    personaId: "opaque-receiver-C9",
  };
  const venta = new Venta(buildVentaInput({
    clienteId: "opaque-payer-B8",
    beneficiario,
  }));
  const snapshot = venta.toVentaSnapshot({
    cliente: { id: "opaque-payer-B8", nombre: "Juan Torres" },
    beneficiario: { ...beneficiario, nombre: "Juanito Torres" },
  });
  assert.equal(venta.toJSON().clienteId, "opaque-payer-B8");
  assert.deepEqual(snapshot.beneficiario, {
    ...beneficiario,
    nombre: "Juanito Torres",
  });
  assert.throws(() => venta.toVentaSnapshot({
    beneficiario: { vinculoId: "otro-vinculo", personaId: beneficiario.personaId, nombre: "Juanito" },
  }), /debe coincidir/);
  assert.equal(Venta.validar(buildVentaInput({ beneficiario })).valida, false);
});

function buildCliente(): Cliente {
  return {
    id: "cliente_001",
    tipoEntidad: "Cliente",
    createdAt: new Date("2026-07-08T10:00:00.000Z"),
    updatedAt: new Date("2026-07-08T10:00:00.000Z"),
    activo: true,
    nombres: "Cliente Test",
    celular: "999999999",
    correo: "cliente@test.com",
    dni: "12345678",
    direccion: "Av. Test 123",
    pseudonimo: "cliente-test",
    historialCompras: [],
    totalGastado: 0,
    categoriaCliente: CategoriaCliente.REGULAR,
  };
}

function buildPersonal(): IUsuario {
  return {
    id: "usuario_001",
    username: "vendedor.test",
    passwordHash: "hash",
    roles: [],
    entidades: [],
    activo: true,
    createdAt: new Date("2026-07-08T10:00:00.000Z"),
    updatedAt: new Date("2026-07-08T10:00:00.000Z"),
    intentosFallidos: 0,
    cuentaBloqueada: false,
    emailVerificado: true,
  };
}

test("Venta y snapshot congelan el beneficiario sin cambiar el pagador", () => {
  const venta = new Venta(buildVentaInput({
    clienteId: "opaque-institution",
    beneficiario: { vinculoId: "opaque-link", personaId: "opaque-person" },
  }));
  const snapshot = venta.toVentaSnapshot({
    cliente: { id: "opaque-institution", nombre: "Instituto del Pacífico" },
    beneficiario: {
      vinculoId: "opaque-link", personaId: "opaque-person", nombre: "Profesora Ana",
    },
  });
  assert.equal(venta.toJSON().clienteId, "opaque-institution");
  assert.deepEqual(venta.toJSON().beneficiario, {
    vinculoId: "opaque-link", personaId: "opaque-person",
  });
  assert.equal(snapshot.beneficiario?.nombre, "Profesora Ana");
  assert.throws(() => venta.toVentaSnapshot({
    cliente: { id: "opaque-institution", nombre: "Instituto del Pacífico" },
    beneficiario: {
      vinculoId: "wrong-link", personaId: "opaque-person", nombre: "Profesora Ana",
    },
  }), /debe coincidir/);
});

function buildCarrito(): ICarritoVenta {
  return {
    id: "cart_001",
    createdAt: new Date("2026-07-08T10:00:00.000Z"),
    updatedAt: new Date("2026-07-08T10:00:00.000Z"),
    nombre: "Mostrador 1",
    items: [
      {
        id: "item_001",
        product: {
          id: "pres_001",
          nombre: "Producto test",
          precioVenta: 10,
          unidadContenido: "unidad" as never,
          imagen: {
            base: "producto.jpg",
            sizes: {
              small: "producto-small.jpg",
              medium: "producto-medium.jpg",
              large: "producto-large.jpg",
            },
          },
        },
        quantity: 1,
        precioUnitario: 10,
        montoTotal: 10,
      },
    ],
    subtotal: 10,
    impuesto: 0,
    total: 10,
    descuentoTotal: 0,
    cantidadItems: 1,
    cantidadTotal: 1,
    procedencia: ProcedenciaVenta.Tienda,
    cliente: buildCliente(),
    personal: buildPersonal(),
  };
}

test("Pedido y Venta comparten exactamente el mismo enum de procedencia", () => {
  assert.equal(PedidoProcedenciaEnum, ProcedenciaComercialEnum);
  assert.equal(ProcedenciaVenta, ProcedenciaComercialEnum);
  assert.equal(ProcedenciaVenta.Tienda, ProcedenciaComercialEnum.TIENDA);
  assert.equal(ProcedenciaVenta.WhatsApp, ProcedenciaComercialEnum.WHATSAPP);
});

test("normaliza serializaciones históricas sin aceptar valores desconocidos", () => {
  assert.equal(
    normalizarProcedenciaComercial("Tienda"),
    ProcedenciaComercialEnum.TIENDA,
  );
  assert.equal(
    normalizarProcedenciaComercial("WhatsApp"),
    ProcedenciaComercialEnum.WHATSAPP,
  );
  assert.equal(
    normalizarProcedenciaComercial("  instagram  "),
    ProcedenciaComercialEnum.INSTAGRAM,
  );
  assert.equal(normalizarProcedenciaComercial("canal_desconocido"), undefined);
  assert.equal(esProcedenciaComercial(ProcedenciaComercialEnum.OTRO), true);
  assert.equal(esProcedenciaComercial("Otro"), false);
});

test("Carrito, Venta y VentaSnapshot rehidratan legacy y escriben uppercase", () => {
  const carrito = CarritoVenta.fromJSON({
    ...buildCarrito(),
    procedencia: "WhatsApp" as unknown as ProcedenciaComercialEnum,
  });
  assert.equal(carrito.procedencia, ProcedenciaComercialEnum.WHATSAPP);
  assert.equal(
    carrito.toJSON().procedencia,
    ProcedenciaComercialEnum.WHATSAPP,
  );

  const venta = new Venta(
    buildVentaInput({
      procedencia: "Tienda" as unknown as ProcedenciaComercialEnum,
    }),
  );
  assert.equal(venta.procedencia, ProcedenciaComercialEnum.TIENDA);
  assert.equal(
    venta.toVentaSnapshot().procedencia,
    ProcedenciaComercialEnum.TIENDA,
  );

  const snapshot = VentaSnapshot.fromJSON({
    ...venta.toVentaSnapshot(),
    procedencia: "Facebook" as unknown as ProcedenciaComercialEnum,
  });
  assert.equal(snapshot.procedencia, ProcedenciaComercialEnum.FACEBOOK);
  assert.equal(
    snapshot.toJSON().procedencia,
    ProcedenciaComercialEnum.FACEBOOK,
  );
});

test("OTRO se conserva en el round-trip comercial", () => {
  const carrito = CarritoVenta.fromJSON({
    ...buildCarrito(),
    procedencia: ProcedenciaComercialEnum.OTRO,
  });
  const venta = Venta.fromCarritoVenta(carrito.toJSON(), "venta_otro");

  assert.equal(venta.procedencia, ProcedenciaComercialEnum.OTRO);
  assert.equal(venta.toJSON().procedencia, ProcedenciaComercialEnum.OTRO);
  assert.equal(
    venta.toVentaSnapshot().procedencia,
    ProcedenciaComercialEnum.OTRO,
  );
});

test("Venta conserva condición de pago en el resumen serializado", () => {
  const venta = new Venta(
    buildVentaInput({ condicionPago: CondicionPagoVenta.CREDITO }),
  );

  assert.equal(venta.condicionPago, CondicionPagoVenta.CREDITO);
  assert.equal(venta.toJSON().condicionPago, CondicionPagoVenta.CREDITO);
});

test("Venta rechaza creación sin condición de pago", () => {
  assert.throws(
    () =>
      new Venta(
        buildVentaInput({
          condicionPago: undefined as unknown as CondicionPagoVenta,
        }),
      ),
    /CondicionPago es requerida/,
  );
});

test("Venta.items es un conteo entero mayor a cero", () => {
  assert.throws(
    () => new Venta(buildVentaInput({ items: 0, snapshotItems: [] })),
    /Venta\.items debe ser un entero mayor a 0/,
  );
  assert.throws(
    () => new Venta(buildVentaInput({ items: 1.5, snapshotItems: undefined })),
    /Venta\.items debe ser un entero mayor a 0/,
  );
});

test("Venta valida que el conteo coincida con el snapshot transitorio", () => {
  assert.throws(
    () =>
      new Venta(
        buildVentaInput({
          items: 2,
          snapshotItems: [buildSnapshotItem()],
        }),
      ),
    /Venta\.items debe coincidir con la cantidad de VentaSnapshot\.items/,
  );
});

test("Venta.toJSON no duplica el array de detalle", () => {
  const venta = new Venta(buildVentaInput());
  const serialized = venta.toJSON();

  assert.equal(serialized.items, 1);
  assert.equal(Array.isArray(serialized.items), false);
  assert.equal("snapshotItems" in serialized, false);
});

test("Venta.fromCarritoVenta construye conteo y snapshot histórico", () => {
  const cliente = buildCliente();
  const personal = buildPersonal();
  const carrito = { ...buildCarrito(), cliente, personal };

  const ventaContado = Venta.fromCarritoVenta(carrito, "venta_contado");
  const ventaCredito = Venta.fromCarritoVenta(carrito, "venta_credito", {
    condicionPago: CondicionPagoVenta.CREDITO,
  });
  const snapshot = ventaContado.toVentaSnapshot();

  assert.equal(ventaContado.items, 1);
  assert.equal(ventaCredito.condicionPago, CondicionPagoVenta.CREDITO);
  assert.equal(ventaContado.clienteId, cliente.id);
  assert.equal(ventaContado.vendedorId, personal.id);
  assert.equal(snapshot.items.length, ventaContado.items);
  assert.equal(snapshot.items[0]?.nombre, "Producto test");
  assert.equal(snapshot.items[0]?.unidadComercial, "unidad");
  assert.equal(snapshot.items[0]?.imagenUrl, "producto-small.jpg");
});

test("VentaSnapshot conserva el vínculo comercial hacia inventario", () => {
  const carrito = buildCarrito();
  Object.assign(carrito.items[0].product, {
    productoBaseId: "producto_base_001",
    unidadBaseInventario: "unidad",
    equivalenciaUnidadBase: 12,
    versionConversion: 3,
  });

  const snapshot = Venta.fromCarritoVenta(
    carrito,
    "venta_inventory_v2",
  ).toVentaSnapshot({ almacenOrigenId: "almacen_001" });
  const item = snapshot.items[0];

  assert.equal(snapshot.almacenOrigenId, "almacen_001");
  assert.equal(item?.cantidadVendida, 1);
  assert.equal(item?.productoBaseId, "producto_base_001");
  assert.equal(item?.unidadBase, "unidad");
  assert.equal(item?.factorConversionBase, 12);
  assert.equal(item?.cantidadBase, 12);
  assert.equal(item?.versionConversion, 3);
});

test("VentaSnapshot conserva un plan de inventario total, disjunto y completo", () => {
  const controlled = buildSnapshotItem({
    id: "item_controlado",
    productoBaseId: "base_controlada",
    unidadBase: "unidad",
    factorConversionBase: 12,
    cantidadBase: 24,
    versionConversion: 2,
  });
  const omitted = buildSnapshotItem({
    id: "item_omitido",
    afectaInventario: false,
  });
  const snapshot = new VentaSnapshot({
    id: "venta_plan:snapshot",
    ventaId: "venta_plan",
    createdAt: 1_000,
    almacenOrigenId: "almacen_001",
    items: [controlled, omitted],
    subtotal: 20,
    impuesto: 0,
    total: 20,
    planInventarioV2: {
      schema: VENTA_INVENTORY_PLAN_SCHEMA,
      version: VENTA_INVENTORY_PLAN_VERSION,
      resueltoAt: 900,
      almacenId: "almacen_001",
      actor: {
        usuarioId: "vendedor_001",
        usuarioNombre: "Operador original",
        dispositivoId: "tablet_001",
        sesionId: "sesion_001",
      },
      registrarMovimientoItemIds: ["item_controlado"],
      omitidosPorPoliticaItemIds: ["item_omitido"],
    },
  }).toJSON();

  assert.deepEqual(snapshot.planInventarioV2, {
    schema: VENTA_INVENTORY_PLAN_SCHEMA,
    version: VENTA_INVENTORY_PLAN_VERSION,
    resueltoAt: 900,
    almacenId: "almacen_001",
    actor: {
      usuarioId: "vendedor_001",
      usuarioNombre: "Operador original",
      dispositivoId: "tablet_001",
      sesionId: "sesion_001",
    },
    registrarMovimientoItemIds: ["item_controlado"],
    omitidosPorPoliticaItemIds: ["item_omitido"],
  });
  assert.equal(snapshot.items[1]?.afectaInventario, false);
  assert.equal(snapshot.items[1]?.productoBaseId, undefined);
});

test("VentaSnapshot exige snapshot físico solo a líneas registradas", () => {
  const registeredWithoutSnapshot = buildSnapshotItem({
    id: "item_registrado_sin_snapshot",
  });

  assert.throws(
    () =>
      new VentaSnapshot({
        id: "venta_plan_sin_snapshot:snapshot",
        ventaId: "venta_plan_sin_snapshot",
        createdAt: 1_000,
        almacenOrigenId: "almacen_001",
        items: [registeredWithoutSnapshot],
        subtotal: 10,
        impuesto: 0,
        total: 10,
        planInventarioV2: {
          schema: VENTA_INVENTORY_PLAN_SCHEMA,
          version: VENTA_INVENTORY_PLAN_VERSION,
          resueltoAt: 900,
          almacenId: "almacen_001",
          actor: { usuarioId: "vendedor_001" },
          registrarMovimientoItemIds: [registeredWithoutSnapshot.id],
          omitidosPorPoliticaItemIds: [],
        },
      }),
    /productoBaseId.*requerido por planInventarioV2/,
  );
});

test("VentaSnapshot permite legado comercial, pero una salida planificada exige versión segura", () => {
  const legacy = new VentaSnapshot({
    id: "venta_legacy:snapshot",
    ventaId: "venta_legacy",
    createdAt: 1_000,
    items: [buildSnapshotItem()],
    subtotal: 10,
    impuesto: 0,
    total: 10,
  });
  assert.equal(legacy.items[0]?.versionConversion, undefined);

  const itemSinVersion = buildSnapshotItem({
    productoBaseId: "base_001",
    unidadBase: "unidad",
    factorConversionBase: 1,
    cantidadBase: 2,
  });
  const plan = {
    schema: VENTA_INVENTORY_PLAN_SCHEMA,
    version: VENTA_INVENTORY_PLAN_VERSION,
    resueltoAt: 900,
    almacenId: "almacen_001",
    actor: { usuarioId: "vendedor_001" },
    registrarMovimientoItemIds: [itemSinVersion.id],
    omitidosPorPoliticaItemIds: [],
  };

  assert.throws(
    () =>
      new VentaSnapshot({
        id: "venta_sin_version:snapshot",
        ventaId: "venta_sin_version",
        createdAt: 1_000,
        almacenOrigenId: "almacen_001",
        items: [itemSinVersion],
        subtotal: 10,
        impuesto: 0,
        total: 10,
        planInventarioV2: plan,
      }),
    /versionConversion.*requerida.*entero seguro positivo/,
  );

  assert.throws(
    () =>
      new VentaSnapshot({
        id: "venta_version_insegura:snapshot",
        ventaId: "venta_version_insegura",
        createdAt: 1_000,
        almacenOrigenId: "almacen_001",
        items: [{
          ...itemSinVersion,
          versionConversion: Number.MAX_SAFE_INTEGER + 1,
        }],
        subtotal: 10,
        impuesto: 0,
        total: 10,
        planInventarioV2: plan,
      }),
    /versionConversion.*entero seguro positivo/,
  );
});

test("VentaSnapshot rechaza planes de inventario ambiguos o parciales", () => {
  const item = buildSnapshotItem({
    productoBaseId: "base_001",
    unidadBase: "unidad",
    factorConversionBase: 1,
    cantidadBase: 2,
    versionConversion: 1,
  });

  assert.throws(
    () =>
      new VentaSnapshot({
        id: "venta_plan_invalido:snapshot",
        ventaId: "venta_plan_invalido",
        createdAt: 1_000,
        almacenOrigenId: "almacen_001",
        items: [item],
        subtotal: 10,
        impuesto: 0,
        total: 10,
        planInventarioV2: {
          schema: VENTA_INVENTORY_PLAN_SCHEMA,
          version: VENTA_INVENTORY_PLAN_VERSION,
          resueltoAt: 900,
          almacenId: "almacen_001",
          actor: { usuarioId: "vendedor_001" },
          registrarMovimientoItemIds: [item.id],
          omitidosPorPoliticaItemIds: [item.id],
        },
      }),
    /ambas particiones/,
  );

  assert.throws(
    () =>
      new VentaSnapshot({
        id: "venta_plan_sin_actor:snapshot",
        ventaId: "venta_plan_sin_actor",
        createdAt: 1_000,
        almacenOrigenId: "almacen_001",
        items: [item],
        subtotal: 10,
        impuesto: 0,
        total: 10,
        planInventarioV2: {
          schema: VENTA_INVENTORY_PLAN_SCHEMA,
          version: VENTA_INVENTORY_PLAN_VERSION,
          resueltoAt: 900,
          almacenId: "almacen_001",
          registrarMovimientoItemIds: [item.id],
          omitidosPorPoliticaItemIds: [],
        } as never,
      }),
    /actor\.usuarioId es requerido/,
  );

});

test("Venta rehidratada exige detalle explícito para construir snapshot", () => {
  const original = new Venta(buildVentaInput());
  const rehidratada = new Venta(original.toJSON() as VentaCreateInput);

  assert.throws(
    () => rehidratada.toVentaSnapshot(),
    /VentaSnapshotBuildContext\.items es requerido/,
  );

  const snapshot = rehidratada.toVentaSnapshot({ items: [buildSnapshotItem()] });
  assert.equal(snapshot.items.length, rehidratada.items);
});

test("VentaSnapshot rechaza detalle que no coincide con Venta.items", () => {
  const venta = new Venta(
    buildVentaInput({ items: 2, snapshotItems: undefined }),
  );

  assert.throws(
    () => venta.toVentaSnapshot({ items: [buildSnapshotItem()] }),
    /Venta\.items debe coincidir con la cantidad de VentaSnapshot\.items/,
  );
});

test("VentaSnapshot preserva información histórica y override", () => {
  const item = buildSnapshotItem({
    nombre: "Zanahoria orgánica",
    imagenUrl: "zanahoria.jpg",
    unidadComercial: "kilogramo",
    montoModificado: true,
  });
  const venta = new Venta(
    buildVentaInput({ items: 1, snapshotItems: [item] }),
  );

  const snapshot = venta.toVentaSnapshot();

  assert.equal(snapshot.items[0]?.nombre, "Zanahoria orgánica");
  assert.equal(snapshot.items[0]?.imagenUrl, "zanahoria.jpg");
  assert.equal(snapshot.items[0]?.unidadComercial, "kilogramo");
  assert.equal(snapshot.items[0]?.montoModificado, true);
});

test("VentaSnapshot acepta descuento y montoRedondeo firmado", () => {
  const item = buildSnapshotItem({
    cantidadVendida: 1,
    precioUnitario: 10,
    total: 10,
    descuento: 2,
  });
  const venta = new Venta(
    buildVentaInput({
      items: 1,
      snapshotItems: [item],
      subtotal: 10,
      impuesto: 0,
      total: 7.8,
      montoRedondeo: -0.2,
    }),
  );

  const snapshot = venta.toVentaSnapshot();

  assert.equal(snapshot.descuentoTotal, 2);
  assert.equal(snapshot.montoRedondeo, -0.2);
  assert.equal(snapshot.total, 7.8);
});

test("Venta.tryToVentaSnapshot no lanza si el snapshot estricto falla", () => {
  const venta = new Venta(
    buildVentaInput({ total: 999 }),
  );

  const result = venta.tryToVentaSnapshot();

  assert.equal(result.snapshot, undefined);
  assert.ok(result.error instanceof Error);
  assert.match(
    result.error.message,
    /VentaSnapshot\.total debe ser consistente/,
  );
});

test("VentaSnapshot trata confirmada y anulada como estados finales", () => {
  assert.equal(isVentaSnapshotImmutableState(VentaState.CONFIRMADA), true);
  assert.equal(isVentaSnapshotImmutableState(VentaState.ANULADA), true);
  assert.equal(isVentaSnapshotImmutableState("DESPACHADA"), false);
});

test("CarritoVenta preserva precioUnitario cuando montoTotal es manual", () => {
  const carrito = new CarritoVenta("cart_override");

  carrito.agregarProducto({
    id: "item_001",
    product: {
      id: "pres_001",
      nombre: "Zanahoria",
      precioVenta: 1.8,
    },
    quantity: 1,
    precioUnitario: 1.8,
    montoTotal: 1.4,
    montoModificado: true,
  });

  const item = carrito.items[0];

  assert.ok(item);
  assert.equal(item.precioUnitario, 1.8);
  assert.equal(item.montoTotal, 1.4);
  assert.equal(item.montoModificado, true);
});

test("CarritoVenta invalida montoModificado al cambiar cantidad", () => {
  const carrito = new CarritoVenta("cart_quantity_reset");

  carrito.agregarProducto({
    id: "item_001",
    product: {
      id: "pres_001",
      nombre: "Zanahoria",
      precioVenta: 1.8,
    },
    quantity: 1,
    precioUnitario: 1.8,
    montoTotal: 1.4,
    montoModificado: true,
  });

  carrito.incrementarCantidad("item_001");

  const item = carrito.items[0];

  assert.ok(item);
  assert.equal(item.quantity, 2);
  assert.equal(item.precioUnitario, 1.8);
  assert.equal(item.montoModificado, false);
  assert.equal(item.montoTotal, 3.6);
});

test("CarritoVenta conserva redondeo monetario a 2 decimales", () => {
  const carrito = new CarritoVenta("cart_rounding");

  carrito.agregarProducto({
    id: "item_001",
    product: {
      id: "pres_001",
      nombre: "Producto test",
      precioVenta: 18.45,
    },
    quantity: 1,
    precioUnitario: 18.45,
  });

  assert.equal(carrito.items[0]?.montoTotal, 18.45);
  assert.equal(carrito.subtotal, 18.45);
});

test("CarritoVenta actualiza updatedAt al mutar items", () => {
  const carrito = new CarritoVenta("cart_touch");
  carrito.updatedAt = new Date("2020-01-01T00:00:00.000Z");

  carrito.agregarProducto({
    id: "item_001",
    product: {
      id: "pres_001",
      nombre: "Producto test",
      precioVenta: 5,
    },
    quantity: 1,
  });

  assert.ok(
    carrito.updatedAt.getTime() >
      new Date("2020-01-01T00:00:00.000Z").getTime(),
  );
});

test("CarritoVenta.fromJSON rechaza quantity inválida", () => {
  const carritoCorrupto = {
    ...buildCarrito(),
    id: "cart_bad",
    items: [
      {
        id: "item_001",
        product: {
          id: "pres_001",
          nombre: "Producto test",
          precioVenta: 10,
        },
        quantity: "abc" as unknown as number,
        precioUnitario: 10,
        montoTotal: 10,
      },
    ],
  } satisfies ICarritoVenta;

  assert.throws(
    () => CarritoVenta.fromJSON(carritoCorrupto),
    /CarritoVenta\.items\[0\]\.quantity debe ser un número finito/,
  );
});

test("Venta y VentaSnapshot conservan descuento global, redondeo y moneda", () => {
  const venta = new Venta(
    buildVentaInput({
      subtotal: 10.43,
      descuentoTotal: 0.2,
      impuesto: 0,
      montoRedondeo: -0.03,
      total: 10.2,
      moneda: "PEN",
    }),
  );
  const aplicadoAt = new Date("2026-09-06T15:00:00.000Z").getTime();
  const snapshot = venta.toVentaSnapshot({
    descuentoVenta: {
      schemaVersion: 1,
      monto: 0.2,
      motivo: "FALTA_SENCILLO",
      aplicadoPor: { id: "user-1", nombre: "Yola" },
      aplicadoAt,
      politicaVersion: 2,
    },
    redondeoPago: {
      schemaVersion: 1,
      monto: -0.03,
      politicaId: "pen-cash-floor-010",
      politicaVersion: 3,
      moneda: "PEN",
      paso: 0.1,
      direccion: "A_FAVOR_CLIENTE",
      aplicacion: "EFECTIVO_TOTAL",
    },
  });

  assert.equal(venta.toJSON().descuentoTotal, 0.2);
  assert.equal(venta.toJSON().moneda, "PEN");
  assert.equal(snapshot.descuentoTotal, 0.2);
  assert.equal(snapshot.descuentoVenta?.motivo, "FALTA_SENCILLO");
  assert.equal(snapshot.redondeoPago?.monto, -0.03);
  assert.equal(snapshot.moneda, "PEN");
  assert.deepEqual(VentaSnapshot.fromJSON(snapshot).toJSON(), snapshot);
});

test("VentaSnapshot exige detalle para motivo OTRO y consistencia de descuentos", () => {
  const base = {
    id: "venta_test_001:snapshot",
    ventaId: "venta_test_001",
    createdAt: Date.now(),
    items: [buildSnapshotItem()],
    subtotal: 10,
    descuentoTotal: 0.2,
    impuesto: 0,
    total: 9.8,
    descuentoVenta: {
      schemaVersion: 1 as const,
      monto: 0.1,
      motivo: "OTRO" as const,
      aplicadoPor: { nombre: "Yola" },
      aplicadoAt: Date.now(),
      politicaVersion: 1,
    },
  };

  assert.throws(
    () => new VentaSnapshot(base),
    /detalle es requerido para OTRO.*descuentoTotal debe sumar/,
  );
});

test("VentaSnapshot rechaza redondeo nuevo a favor del comercio", () => {
  assert.throws(
    () =>
      new VentaSnapshot({
        id: "venta_test_001:snapshot",
        ventaId: "venta_test_001",
        createdAt: Date.now(),
        items: [buildSnapshotItem()],
        subtotal: 10,
        impuesto: 0,
        montoRedondeo: 0.05,
        total: 10.05,
        moneda: "PEN",
        redondeoPago: {
          schemaVersion: 1,
          monto: 0.05,
          politicaId: "invalid-up",
          politicaVersion: 1,
          moneda: "PEN",
          paso: 0.1,
          direccion: "A_FAVOR_CLIENTE",
          aplicacion: "EFECTIVO_TOTAL",
        },
      }),
    /no puede favorecer al comercio/,
  );
});

test("VentaSnapshot preserva redondeo legacy positivo sin inventar política", () => {
  const legacy = new VentaSnapshot({
    id: "venta_legacy:snapshot",
    ventaId: "venta_legacy",
    createdAt: Date.now(),
    items: [buildSnapshotItem()],
    subtotal: 10,
    impuesto: 0,
    montoRedondeo: 0.5,
    total: 10.5,
  }).toJSON();

  assert.equal(legacy.montoRedondeo, 0.5);
  assert.equal(legacy.redondeoPago, undefined);
  assert.equal(legacy.moneda, undefined);
});

test("catálogo publica todos los motivos de descuento de venta", () => {
  assert.deepEqual(MOTIVOS_DESCUENTO_VENTA, [
    "FALTA_SENCILLO",
    "CORTESIA",
    "PRECIO_ACORDADO",
    "PROMOCION_MANUAL",
    "OTRO",
  ]);
});

test("VentaSnapshot congela la oferta con opción gratuita y extra cobrado", () => {
  const ofertaComercial = {
    schemaVersion: 1 as const,
    presentacionId: "pres_opaca_8b0c",
    productoRestauranteId: "restaurant_opaco_31",
    selecciones: [
      {
        grupoId: "grupo_opaco_a",
        opcionId: "opcion_opaca_gratis",
        grupoNombre: "Término",
        opcionNombre: "Bien cocido",
        cantidad: 1,
        precioExtraUnitario: { minorUnits: 0, currency: "PEN" as const },
      },
      {
        grupoId: "grupo_opaco_b",
        opcionId: "opcion_opaca_extra",
        grupoNombre: "Extras",
        opcionNombre: "Queso",
        cantidad: 2,
        precioExtraUnitario: { minorUnits: 150, currency: "PEN" as const },
      },
    ],
  };
  const snapshot = new VentaSnapshot({
    id: "snapshot_opaco_17",
    ventaId: "venta_opaca_42",
    createdAt: 1,
    cliente: { id: " cliente / α ", nombre: "Institución vigente" },
    beneficiario: {
      vinculoId: "vinculo-opaco",
      personaId: "persona-opaca",
      nombre: "Beneficiaria vigente",
    },
    items: [buildSnapshotItem({
      presentacionId: ofertaComercial.presentacionId,
      ofertaComercial,
    })],
    subtotal: 10,
    impuesto: 0,
    total: 10,
  });

  ofertaComercial.selecciones[0].opcionNombre = "Mutado después";
  assert.equal(snapshot.items[0]?.ofertaComercial?.selecciones[0]?.opcionNombre, "Bien cocido");
  assert.equal(snapshot.items[0]?.ofertaComercial?.selecciones[1]?.precioExtraUnitario.minorUnits, 150);
  assert.equal(Object.isFrozen(snapshot.items[0]?.ofertaComercial?.selecciones), true);
  assert.equal(Object.isFrozen(snapshot.items[0]?.ofertaComercial?.selecciones[0]), true);

  const serialized = snapshot.toJSON();
  assert.equal(serialized.cliente?.id, " cliente / α ");
  assert.equal(serialized.beneficiario?.personaId, "persona-opaca");
  assert.deepEqual(serialized.items[0]?.ofertaComercial?.selecciones.map((selection) =>
    selection.precioExtraUnitario.minorUnits), [0, 150]);
  (serialized.items[0]!.ofertaComercial!.selecciones[0] as { opcionNombre: string }).opcionNombre = "Mutado en JSON";
  assert.equal(snapshot.items[0]?.ofertaComercial?.selecciones[0]?.opcionNombre, "Bien cocido");
  assert.deepEqual(VentaSnapshot.fromJSON(snapshot.toJSON()).toJSON(), snapshot.toJSON());
});

test("VentaSnapshot acepta legado sin oferta y rechaza presentación contradictoria", () => {
  const legacy = new VentaSnapshot({
    id: "snapshot_legacy",
    ventaId: "venta_legacy",
    createdAt: 1,
    items: [buildSnapshotItem()],
    subtotal: 10,
    impuesto: 0,
    total: 10,
  });
  assert.equal("ofertaComercial" in legacy.toJSON().items[0]!, false);

  assert.throws(() => new VentaSnapshot({
    id: "snapshot_invalido",
    ventaId: "venta_invalida",
    createdAt: 1,
    items: [buildSnapshotItem({
      ofertaComercial: {
        schemaVersion: 1,
        presentacionId: "otra_presentacion",
        selecciones: [],
      },
    })],
    subtotal: 10,
    impuesto: 0,
    total: 10,
  }), /presentacionId debe coincidir/);
});

test("VentaSnapshot conserva el vencimiento como fecha civil opcional", () => {
  const base = {
    id: " instantánea / α ",
    ventaId: " venta / β ",
    createdAt: 1,
    items: [buildSnapshotItem()],
    subtotal: 10,
    impuesto: 0,
    total: 10,
  };
  assert.equal(new VentaSnapshot(base).toJSON().creditDueOn, undefined);
  const snapshot = new VentaSnapshot({ ...base, creditDueOn: "2028-02-29" });
  assert.equal(VentaSnapshot.fromJSON(snapshot.toJSON()).creditDueOn, "2028-02-29");
  assert.throws(() => new VentaSnapshot({ ...base, creditDueOn: "2026-02-29" }), /creditDueOn/);
});
