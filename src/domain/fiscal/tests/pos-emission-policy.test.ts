import { test } from "node:test";
import assert from "node:assert/strict";
import { assertCreatePosPolicy, evaluatePosDocument, samePosCase, effectivePosRules, readPosPolicyScope,
  POS_PAYMENT_METHODS, type PosSaleCase, type PosPolicyScope, type PosPolicyAction } from "../contracts/emision-venta";
const cases:PosSaleCase[]=[...POS_PAYMENT_METHODS.map(m=>({condicionPago:"CONTADO" as const,metodoPago:m})),{condicionPago:"CREDITO"}];
const scope={tenantId:"alpha",emisorRuc:"20123456789",entorno:"DEMO" as const};
const none={seleccion:"NINGUNO" as const,origen:"OPERADOR" as const,politicaAplicada:{modo:"MANUAL" as const}};
for(const caso of cases) for(const accion of ["EXIGIR_COMPROBANTE","SUGERIR_BOLETA"] as PosPolicyAction[]){
  test(JSON.stringify([caso,accion]),()=>{
    const rule={politicaId:"x",caso,accion};
    for(const candidate of cases){const match=samePosCase(caso,candidate);
      assert.equal(evaluatePosDocument("MANUAL",[rule],candidate).selection?.seleccion,match?"BOLETA":undefined);
      assert.equal(evaluatePosDocument("MANUAL",[rule],candidate,none).selection?.seleccion,match && accion==="EXIGIR_COMPROBANTE"?"BOLETA":"NINGUNO");
      assert.equal(evaluatePosDocument("AUTOMATICA",[rule],candidate,none).rule,undefined);
    }
    const command={version:1,operationId:"op",politicaId:"p",empresaDocumentoId:"opaque",emisorRuc:scope.emisorRuc,entorno:scope.entorno,caso,accion};
    assert.doesNotThrow(()=>assertCreatePosPolicy(command));assert.throws(()=>assertCreatePosPolicy({...command,estado:"ACTIVA"}));
  });
}
test("fallback, tenant scope, history and invalid revision",()=>{
  const rule={politicaId:"x",operationId:"h",actorId:"actor",registradaEn:2,revisionAlta:1,caso:cases[0],accion:"SUGERIR_BOLETA" as const,estado:"INACTIVA" as const};
  const s:PosPolicyScope={...scope,revisionCatalogo:2,revisionOperativa:2,reglas:[rule],historial:[{revision:1,activas:["x"]},{revision:2,activas:[]}]};
  assert.deepEqual(effectivePosRules(s,false),[]);assert.equal(effectivePosRules(s,false,1)[0].politicaId,"x");
  assert.equal(readPosPolicyScope({version:1,ambitos:[s]},{...scope,tenantId:"beta"}),undefined);
  assert.throws(()=>readPosPolicyScope({version:1,ambitos:[{...s,revisionOperativa:5}]},scope));
  assert.equal(effectivePosRules(undefined,true).length,3);
});
