import { describe, expect, it } from "vitest";
import { naRotaDaSemana, rotaDaSemanaAberta, semDataNoPedido } from "@/lib/regras/rota-semanal";
import { falasDaEquipe, type MensagemHistorico } from "@/lib/regras/whatsapp";

describe("rota da semana", () => {
  it("vale para Angra e Paraty, até o prazo", () => {
    for (const cidade of ["Angra dos Reis (Ilha Grande)", "Paraty", "Prainha de Mambucaba - Paraty", "Japuíba"]) {
      expect(naRotaDaSemana({ cidade })).toBe(true);
      expect(semDataNoPedido({ cidade })).toBe(true);
    }
    for (const cidade of ["Itaguaí", "Mangaratiba", "Barracão", null]) expect(naRotaDaSemana({ cidade })).toBe(false);
    // Paracambi também pede sem data, mas não é da rota de Angra
    expect([semDataNoPedido({ cidade: "Paracambi" }), naRotaDaSemana({ cidade: "Paracambi" })]).toEqual([true, false]);
    for (const cidade of ["Itaguaí", "Mangaratiba", "Seropédica", null]) expect(semDataNoPedido({ cidade })).toBe(false);
    expect(rotaDaSemanaAberta("2027-01-03")).toBe(true);
    expect(rotaDaSemanaAberta("2027-01-04")).toBe(false);
  });
});

describe("falas da equipe", () => {
  const m = (autor: string, texto: string): MensagemHistorico => ({ direcao: autor === "cliente" ? "entrada" : "saida", autor, texto, tipo: "text", criado_em: "" });
  it("separa só o que a equipe escreveu", () => {
    expect(falasDaEquipe([m("cliente", "oi"), m("robo", "olá")])).toBe("");
    const r = falasDaEquipe([m("robo", "Quer degustação?"), m("equipe", "temos clientes\naí perto"), m("cliente", "ok")]);
    expect(r).toContain('- "temos clientes aí perto"');
    expect(r).not.toContain("Quer degustação?");
  });
});
