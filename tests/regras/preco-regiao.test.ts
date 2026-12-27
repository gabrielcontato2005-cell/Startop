import { describe, expect, it } from "vitest";
import { calcularDescontos } from "@/lib/regras/pedido";
import { entregaPagaPrecoDaRegiao, pagaPrecoDaRegiao, precoAngraParaty } from "@/lib/regras/preco-regiao";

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
    expect(pagaPrecoDaRegiao(angra, 74)).toBe(false);
    expect(pagaPrecoDaRegiao(angra, 74.1)).toBe(true);
    expect(pagaPrecoDaRegiao({ cidade: "Rio de Janeiro", bairro: "Bangu" }, 90)).toBe(false);
    expect(pagaPrecoDaRegiao({ cidade: "Mangaratiba", bairro: "Conceição de Jacareí" }, 90)).toBe(false);
  });

  it("sem distância: Paraty sempre paga (fica toda acima do limite), Angra não", () => {
    expect(pagaPrecoDaRegiao({ cidade: "Paraty" }, null)).toBe(true);
    expect(pagaPrecoDaRegiao({ cidade: "Angra dos Reis" }, null)).toBe(false);
  });

  it("a distância do cadastro da região vale mais que a do mapa", () => {
    const angra = { cidade: "Angra dos Reis", bairro: "Centro" };
    expect(entregaPagaPrecoDaRegiao({ ...angra, distancia_km: 72.3 }, angra, 76)).toBe(false);
    expect(entregaPagaPrecoDaRegiao({ cidade: "Itaguaí", bairro: "Centro", distancia_km: 5 }, angra, 85)).toBe(true);
    expect(entregaPagaPrecoDaRegiao(null, angra, 85)).toBe(true);
  });
});

describe("tabela de Angra e Paraty", () => {
  const { produtos, regras } = precoAngraParaty(catalogo);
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
    expect(precoAngraParaty([p("x", "Sorvete premium", "sorvete", 10, 9900)]).produtos[0].preco_centavos).toBe(9900);
  });
});
