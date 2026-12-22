import { describe, expect, it } from "vitest";
import { diasSemEntrega, equipeTrabalhando, pausaAoChamarEquipe, voltaDaEquipe } from "@/lib/regras/equipe";

// horários em UTC; Brasília = UTC-3
describe("horário da equipe", () => {
  it("terça 10h trabalha, terça 18h não", () => {
    expect(equipeTrabalhando("08:00", "17:00", new Date("2026-12-22T13:00:00Z"))).toBe(true);
    expect(equipeTrabalhando("08:00", "17:00", new Date("2026-12-22T21:00:00Z"))).toBe(false);
  });
  it("segunda não trabalha e volta na terça", () => {
    const seg = new Date("2026-12-28T13:00:00Z");
    expect(equipeTrabalhando("08:00", "17:00", seg)).toBe(false);
    expect(voltaDaEquipe("08:00", seg)).toBe("amanhã às 08:00");
  });
  it("noite de 23/12 pula 24 e 25 e volta sábado 26", () => {
    expect(voltaDaEquipe("08:00", new Date("2026-12-23T22:00:00Z"))).toBe("sábado (26/12) às 08:00");
  });
  it("de madrugada volta hoje", () => {
    expect(voltaDaEquipe("08:00", new Date("2026-12-22T08:00:00Z"))).toBe("hoje às 08:00");
  });
  it("robô pausa até o fechamento, e não pausa fora do expediente", () => {
    expect(pausaAoChamarEquipe("08:00", "17:00", 12, new Date("2026-12-22T13:00:00Z"))).toBe(7 * 60);
    expect(pausaAoChamarEquipe("08:00", "17:00", 2, new Date("2026-12-22T13:00:00Z"))).toBe(120);
    expect(pausaAoChamarEquipe("08:00", "17:00", 12, new Date("2026-12-22T23:00:00Z"))).toBe(0);
    expect(pausaAoChamarEquipe("08:00", "17:00", 12, new Date("2026-12-28T13:00:00Z"))).toBe(0);
  });
  it("lista os dias sem entrega", () => {
    expect(diasSemEntrega(3, new Date("2026-12-22T13:00:00Z"))).toBe("24/12 (véspera de Natal), 25/12 (Natal)");
  });
});
