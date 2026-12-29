import { describe, expect, it } from "vitest";
import { lugarDaRota, ROTAS_AVISADAS, rotasAbertas, semDataNoPedido } from "@/lib/regras/rota-semanal";
import { falasDaEquipe, type MensagemHistorico } from "@/lib/regras/whatsapp";

const angra = ROTAS_AVISADAS.angra_paraty;

describe("rota da semana", () => {
  it("vale para Angra e Paraty, até o prazo", () => {
    for (const cidade of ["Angra dos Reis (Ilha Grande)", "Paraty", "Prainha de Mambucaba - Paraty", "Japuíba"]) {
      expect(angra.vale({ cidade })).toBe(true);
      expect(semDataNoPedido({ cidade })).toBe(true);
    }
    for (const cidade of ["Itaguaí", "Mangaratiba", "Barracão", null]) expect(angra.vale({ cidade })).toBe(false);
    expect(rotasAbertas("2027-01-03")).toEqual(["paracambi", "mangaratiba", "angra_paraty"]);
    expect(rotasAbertas("2027-01-04")).toEqual(["paracambi", "mangaratiba"]);
  });

  it("Paracambi já vem marcada; as vizinhas entram na lista desmarcadas; Seropédica fica fora", () => {
    const { vale, marcado } = ROTAS_AVISADAS.paracambi;
    for (const cidade of ["Paracambi centro", "Lages - Paracambi"]) expect([vale({ cidade }), marcado({ cidade })]).toEqual([true, true]);
    for (const cidade of ["Mendes", "Japeri"]) expect([vale({ cidade }), marcado({ cidade })]).toEqual([true, false]);
    expect(vale({ cidade: "Seropédica" })).toBe(false);
    const m = ROTAS_AVISADAS.mangaratiba;
    for (const cidade of ["Mangaratiba", "Muriqui", "Itacuruçá", "Conceição de Jacareí"]) expect(m.vale({ cidade })).toBe(true);
    expect(m.vale({ cidade: "Coroa Grande" })).toBe(false);
  });
});

describe("lugar da rota", () => {
  it("Muriqui e Coroa Grande contam separados; Itaguaí, Seropédica e Zona Oeste não têm quantidade", () => {
    const de = (cidade: string | null, bairro = "") => lugarDaRota({ cidade, bairro });
    expect(de("Mangaratiba", "MURIQUI")).toBe("muriqui");
    expect(de("Mangaratiba", "Itacuruçá")).toBe("mangaratiba");
    expect(de("Itaguai", "Coroa grande")).toBe("coroa_grande");
    expect(de("Paraty", "Prainha mambucaba")).toBe("angra");
    expect(de("Paraty", "Centro")).toBe("paraty");
    expect(de("Japeri")).toBe("paracambi");
    for (const [c, b] of [["Itaguaí", "Centro"], ["Seropédica", ""], ["Rio de Janeiro", "Santa Cruz"], [null, ""]] as const) {
      expect(de(c, b)).toBeNull();
      expect(semDataNoPedido({ cidade: c, bairro: b })).toBe(false);
    }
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
