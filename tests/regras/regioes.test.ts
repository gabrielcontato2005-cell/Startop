import { describe, expect, it } from "vitest";
import { cidadeParaMapa, estimarRota, pontoNaRegiao, regiaoDoEndereco, rotasParaJuntar } from "@/lib/regras/regioes";

const loja = { lat: -22.853, lng: -43.788 };
const itaguai = { lat: -22.87, lng: -43.77 };
const mangaratiba = { lat: -22.96, lng: -44.04 };
const angra = { lat: -23.0, lng: -44.32 };
const campoGrande = { lat: -22.9, lng: -43.56 };

describe("região do endereço", () => {
  it.each([
    ["Itaguai", "Centro", "itaguai"],
    ["Itaguaí", "Vila Geny", "itaguai"],
    ["Rj", "Itaguai", "itaguai"],
    [null, "AMENDOEIRA", "itaguai"],
    ["Mangaratiba", "Coroa grande", "itaguai"],
    ["Mangaratiba", null, "mangaratiba"],
    ["Ibicui. Mangaratiba", null, "mangaratiba"],
    ["Mangaratiba", "Ibicuí", "mangaratiba"],
    ["rio de janeiro", "itacuruça", "mangaratiba"],
    ["Conceiçao de jacarei", null, "mangaratiba"],
    ["Angra dos Reis", "Praia Grande", "angra"],
    ["Angra dos Reis", "JACUECANGA", "angra"],
    ["Prainha de Mambucaba Paraty", null, "angra"],
    ["Paraty Novo horizonte", null, "paraty"],
    ["Rio de Janeiro", "Inhoaíba", "zona_oeste"],
    ["Campo Grande", null, "zona_oeste"],
    ["Paracambi", "Guarajuba", "seropedica"],
  ])("%s / %s → %s", (cidade, bairro, regiao) => {
    expect(regiaoDoEndereco({ cidade, bairro })).toBe(regiao);
  });

  it("sem cidade usa o ponto no mapa; longe de tudo ou sem nada fica sem região", () => {
    expect(regiaoDoEndereco({ cidade: null, bairro: "Centro" }, angra)).toBe("angra");
    expect(regiaoDoEndereco({ cidade: "Atibaia" }, { lat: -23.11, lng: -46.55 })).toBeNull();
    expect(regiaoDoEndereco({ cidade: null, bairro: null })).toBeNull();
  });
});

describe("achar no mapa", () => {
  it("cidade em branco ou trocada usa a da região; cidade certa fica", () => {
    expect(cidadeParaMapa(null, "itaguai")).toBe("Itaguaí");
    expect(cidadeParaMapa("rio de janeiro", "mangaratiba")).toBe("Mangaratiba");
    expect(cidadeParaMapa("Mangaratiba", "itaguai")).toBe("Mangaratiba");
    expect(cidadeParaMapa("Rio de Janeiro", "zona_oeste")).toBe("Rio de Janeiro");
  });

  it("recusa ponto em outra cidade, aceita Mambucaba na rota de Angra", () => {
    expect(pontoNaRegiao(campoGrande, "angra")).toBe(false);
    expect(pontoNaRegiao({ lat: -23.025, lng: -44.52 }, "angra")).toBe(true);
  });
});

describe("juntar rotas no mesmo dia", () => {
  const g = (regiao: "itaguai" | "mangaratiba" | "angra" | "zona_oeste", ponto: typeof loja, minutosParado = 20) => ({ regiao, pontos: [ponto], minutosParado });

  it("Mangaratiba fica no caminho de Angra: junta e economiza estrada", () => {
    const [j] = rotasParaJuntar(loja, [g("mangaratiba", mangaratiba), g("angra", angra)], 9 * 60);
    expect(j.regioes).toEqual(["mangaratiba", "angra"]);
    expect(j.km).toBeLessThan(j.kmSeparadas);
  });

  it("não junta lados opostos nem o que não cabe no expediente", () => {
    expect(rotasParaJuntar(loja, [g("angra", angra), g("zona_oeste", campoGrande)], 9 * 60)).toEqual([]);
    expect(rotasParaJuntar(loja, [g("mangaratiba", mangaratiba), g("angra", angra)], 60)).toEqual([]);
  });

  it("estimativa inclui a volta e o tempo parado", () => {
    const e = estimarRota(loja, [itaguai], 10);
    expect(e.minutos).toBeCloseTo((e.km / 45) * 60 + 10);
  });
});
