import { describe, expect, it } from "vitest";
import { calcularDescontos } from "@/lib/regras/pedido";
import { aplicarTabela, regiaoDePreco, tabelaDaEntrega, tabelaDaEntregaComCadastro, tabelaDoPedido } from "@/lib/regras/preco-regiao";

const p = (id: string, linha: string, categoria: string, tamanho_litros: number, preco_centavos: number) => ({ id, linha, linha_id: linha, categoria, tamanho_litros, preco_centavos });
const catalogo = [
  p("banana10", "Açaí tradicional", "acai", 10, 9800),
  p("banana5", "Açaí tradicional", "acai", 5, 5500),
  p("ninho10", "Açaí mesclado", "acai", 10, 10300),
  p("flocos", "Sorvete tradicional", "sorvete", 10, 7000),
  p("oreo", "Sorvete premium", "sorvete", 10, 8400),
  p("creme", "Sorvete Creme Americano", "sorvete", 10, 8400),
];

describe("quem paga a tabela de Angra e Paraty", () => {
  it("só acima de 74 km e só em Angra e Paraty", () => {
    const angra = { cidade: "Angra dos Reis", bairro: "Frade" };
    expect(tabelaDaEntrega(angra, 74)).toBeNull();
    expect(tabelaDaEntrega(angra, 74.1)).toBe("angra_paraty");
    expect(tabelaDaEntrega({ cidade: "Rio de Janeiro", bairro: "Bangu" }, 90)).toBeNull();
    expect(tabelaDaEntrega({ cidade: "Mangaratiba", bairro: "Conceição de Jacareí" }, 90)).toBeNull();
  });

  it("sem distância: Paraty sempre paga (fica toda acima do limite), Angra não", () => {
    expect(tabelaDaEntrega({ cidade: "Paraty" }, null)).toBe("angra_paraty");
    expect(tabelaDaEntrega({ cidade: "Angra dos Reis" }, null)).toBeNull();
  });

  it("a distância do cadastro da região vale mais que a do mapa", () => {
    const angra = { cidade: "Angra dos Reis", bairro: "Centro" };
    expect(tabelaDaEntregaComCadastro({ ...angra, distancia_km: 72.3 }, angra, 76)).toBeNull();
    expect(tabelaDaEntregaComCadastro({ cidade: "Itaguaí", bairro: "Centro", distancia_km: 5 }, angra, 85)).toBe("angra_paraty");
    expect(tabelaDaEntregaComCadastro(null, angra, 85)).toBe("angra_paraty");
  });
});

describe("quem paga a tabela de Paracambi", () => {
  it("Paracambi e as vizinhas, com ou sem distância; Seropédica não", () => {
    for (const cidade of ["Paracambi", "PARACAMBI - RJ", "Japeri", "Engenheiro Paulo de Frontin", "Mendes"]) {
      expect(tabelaDaEntrega({ cidade, bairro: "Centro" }, null)).toBe("paracambi");
      expect(tabelaDaEntrega({ cidade, bairro: "Santa Cruz" }, 43)).toBe("paracambi");
    }
    expect(regiaoDePreco({ cidade: "", bairro: "Paracambi" })).toBe("paracambi");
    expect(regiaoDePreco({ cidade: "Seropédica", bairro: "Boa Esperança" })).toBeNull();
    expect(regiaoDePreco({ cidade: "Itaguaí", bairro: "Estrada de Paracambi" })).toBeNull();
    expect(regiaoDePreco({ cidade: "Itaguaí", bairro: "Vila Mendes" })).toBeNull();
  });

  it("pedido de antes da regra fica no preço normal", () => {
    const p = { cidade: "Paracambi", bairro: "Guarajuba", distancia_km: 43.3 };
    expect(tabelaDoPedido(p, "2026-12-27T20:00:00Z")).toBeNull();
    expect(tabelaDoPedido(p, new Date("2026-12-29T12:00:00Z"))).toBe("paracambi");
  });
});

describe("tabela de Paracambi", () => {
  const { produtos, regras } = aplicarTabela("paracambi", catalogo);
  const mapa = new Map(produtos.map((x) => [x.id, x]));

  it("sorvete a R$ 84 e R$ 88, açaí no preço normal", () => {
    expect(Object.fromEntries(produtos.map((x) => [x.id, x.preco_centavos]))).toEqual({ banana10: 9800, banana5: 5500, ninho10: 10300, flocos: 8400, oreo: 8800, creme: 8800 });
  });

  it("R$ 2 a menos por caixa a partir de 10, no açaí e no sorvete, contados separados", () => {
    const d = calcularDescontos([{ produto_id: "banana10", quantidade: 10 }, { produto_id: "flocos", quantidade: 9 }], mapa, regras);
    expect(Object.fromEntries(d)).toEqual({ banana10: 2000 });
    const s = calcularDescontos([{ produto_id: "flocos", quantidade: 6 }, { produto_id: "oreo", quantidade: 4 }], mapa, regras);
    expect(Object.fromEntries(s)).toEqual({ flocos: 1200, oreo: 800 });
  });
});

describe("tabela de Angra e Paraty", () => {
  const { produtos, regras } = aplicarTabela("angra_paraty", catalogo);
  const preco = Object.fromEntries(produtos.map((x) => [x.id, x.preco_centavos]));
  const mapa = new Map(produtos.map((x) => [x.id, x]));

  it("troca só a caixa de 10 L", () => {
    expect(preco).toEqual({ banana10: 10000, banana5: 5500, ninho10: 10400, flocos: 9000, oreo: 9200, creme: 9200 });
  });

  it("a partir de 10: R$ 3 no açaí e R$ 4 no sorvete, contados separados e sem somar com a promoção normal", () => {
    const d = calcularDescontos([{ produto_id: "banana10", quantidade: 6 }, { produto_id: "ninho10", quantidade: 4 }, { produto_id: "flocos", quantidade: 9 }], mapa, regras);
    expect(Object.fromEntries(d)).toEqual({ banana10: 1800, ninho10: 1200 });
    const s = calcularDescontos([{ produto_id: "flocos", quantidade: 5 }, { produto_id: "oreo", quantidade: 4 }, { produto_id: "creme", quantidade: 1 }], mapa, regras);
    expect([...s.values()].reduce((a, b) => a + b, 0)).toBe(4000);
  });

  it("nunca baixa um preço que já está maior", () => {
    expect(aplicarTabela("angra_paraty", [p("x", "Sorvete premium", "sorvete", 10, 9900)]).produtos[0].preco_centavos).toBe(9900);
  });
});
