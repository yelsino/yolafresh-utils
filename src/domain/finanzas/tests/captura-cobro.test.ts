import assert from "node:assert/strict";
import test from "node:test";
import {
  validarCapturaCobroCliente,
  serializarPlanEjecucionCobroClienteCanonico,
  type PlanEjecucionCobroCliente,
  type CapturaCobroCliente,
} from "../contracts/cuenta-cliente.contract";

const cash = {
  version: 1,
  medio: "EFECTIVO",
  recibido: 200,
  vuelto: 50,
} as const;
const recibos = [
  { pagoId: " y / 9 ", proveedor: "YAPE", monto: 80 },
  { pagoId: "Δ", proveedor: "PLIN", monto: 70 },
];
const digital = { version: 1 as const, medio: "DIGITAL" as const, recibos };
test("El origen declarado y la evidencia son parte de la identidad, sin suplantar al banco", () => {
  const base = { pagoId: "Ω / opaco", proveedor: "OTRO", monto: 150 };
  const trusted = { ...base, declaracion: { tipo: "CONFIAR" as const } };
  const proof = { ...base, declaracion: { tipo: "EVIDENCIA" as const, evidenciaId: "foto / Δ" } };
  const canonical = (r: typeof base) => serialize({ ...digital, recibos: [r] });
  assert.notEqual(canonical(trusted), canonical(base));
  assert.notEqual(canonical(trusted), canonical(proof));
  assert.throws(() => canonical({ ...trusted, proveedor: "YAPE" }));
  assert.throws(() => serialize({ ...digital, recibos: [
    { ...proof, monto: 75 }, { ...proof, pagoId: "otro", monto: 75 },
  ] }));
});
const component = (captura: CapturaCobroCliente) => ({
  tipo: "DINERO_NUEVO" as const,
  metodoPago: captura.medio,
  captura,
  montoRecibidoEsperado: 150,
  montoAplicadoEsperado: 150,
  claveIdempotencia: "opaca",
  creditos: [{ movimientoDestinoId: "otro", montoAplicadoEsperado: 150 }],
});
const serialize = (captura: CapturaCobroCliente) =>
  serializarPlanEjecucionCobroClienteCanonico({
    montoAplicadoEsperado: 150,
    componentes: [component(captura)],
  } satisfies PlanEjecucionCobroCliente);
test("El billete y el vuelto forman parte de la identidad del cobro", () => {
  assert.notEqual(
    serialize(cash),
    serialize({ ...cash, recibido: 150, vuelto: 0 }),
  );
  for (const recibido of [149.99, NaN, 200.001, -200])
    assert.throws(() => serialize({ ...cash, recibido }));
  assert.throws(() => serialize({ ...cash, vuelto: 49.99 }));
  assert.throws(() => validarCapturaCobroCliente(cash, "DIGITAL", 150, 150));
  assert.throws(() => validarCapturaCobroCliente(cash, "EFECTIVO", 150, 149));
});
test("Recibos opacos únicos, con total exacto y orden canónico", () => {
  assert.equal(
    serialize(digital),
    serialize({ ...digital, recibos: [...recibos].reverse() }),
  );
  assert.throws(() =>
    serialize({
      ...digital,
      recibos: [recibos[0], { ...recibos[0], monto: 70 }],
    }),
  );
  assert.throws(() => serialize({ ...digital, recibos: [] }));
  assert.throws(() => serialize({ ...digital, recibos: [recibos[0]] }));
  assert.throws(() =>
    serializarPlanEjecucionCobroClienteCanonico({
      montoAplicadoEsperado: 300,
      componentes: [
        component(cash),
        { ...component(digital), captura: undefined },
      ],
    }),
  );
});
