import test from "node:test";
import assert from "node:assert/strict";
import { formatMonthValue } from "./financeMonth.ts";

test("preserva competências antigas em português sem derrubar a tela", () => {
  assert.equal(formatMonthValue("dezembro de 2026"), "dezembro de 2026");
  assert.equal(formatMonthValue(" novembro de 2026 "), "novembro de 2026");
});
test("formata competências ISO da recorrência", () => {
  for (const value of ["2026-12", "2026-12-10", "2026-12-10T00:00:00.000Z"]) {
    assert.equal(formatMonthValue(value), "dezembro de 2026");
  }
});
test("tolera valores ausentes ou inválidos sem lançar RangeError", () => {
  for (const value of [null, undefined, ""])
    assert.equal(formatMonthValue(value), "Mês não informado");
  for (const value of ["2026-00", "2026-13", "inválido"])
    assert.equal(formatMonthValue(value), value);
});
