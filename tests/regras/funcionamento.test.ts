import { describe, expect, it } from "vitest";
import { motivoSemEntrega, pascoa, proximoDiaComEntrega } from "@/lib/regras/funcionamento";

describe("dias sem entrega", () => {
  it("segundas e festas de fim de ano fecham; os outros dias, inclusive domingo, funcionam", () => {
    expect(motivoSemEntrega("2026-12-21")).toBe("segunda-feira");
    for (const d of ["2026-12-24", "2026-12-25", "2026-12-31", "2027-01-01"]) expect(motivoSemEntrega(d)).not.toBeNull();
    for (const d of ["2026-12-22", "2026-12-23", "2026-12-26", "2026-12-27"]) expect(motivoSemEntrega(d)).toBeNull();
  });

  it("pula para o próximo dia que funciona", () => {
    expect(proximoDiaComEntrega("2026-12-24")).toBe("2026-12-26");
    expect(proximoDiaComEntrega("2026-12-28")).toBe("2026-12-29");
    expect(proximoDiaComEntrega("2026-12-22")).toBe("2026-12-22");
  });
});

describe("feriados nacionais", () => {
  it("fixos e Sexta-feira Santa fecham", () => {
    expect(motivoSemEntrega("2027-04-21")).toBe("Tiradentes");
    expect(motivoSemEntrega("2027-11-20")).toBe("Consciência Negra");
    expect(pascoa(2027)).toBe("2027-03-28");
    expect(motivoSemEntrega("2027-03-26")).toBe("Sexta-feira Santa");
    expect(motivoSemEntrega("2027-03-25")).toBeNull();
  });
});
