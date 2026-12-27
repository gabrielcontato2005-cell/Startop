import type { ProdutoPreco, RegraDesconto } from "./pedido";
import { regiaoDoEndereco } from "./regioes";

/**
 * Regra do dono (27/12/2026): na entrega em Angra dos Reis e Paraty, acima de 74 km da loja, as caixas de 10 L têm preço próprio
 * porque a viagem é longa. A partir de 10 caixas (sabores somados), cada uma sai mais barata: açaí e sorvete contam separado.
 * Mudou aqui? Troque também as artes public/catalogo/tabela-*-angra-paraty.png.
 */
export const PRECO_ANGRA_PARATY = {
  acima_de_km: 74,
  tamanho_litros: 10,
  qtd_minima: 10,
  /** `premium`: no açaí é o mesclado; no sorvete, a linha premium e o creme americano, que têm o mesmo preço na tabela normal */
  acai: { tradicional: 10000, premium: 10400, desconto: 300 },
  sorvete: { tradicional: 9000, premium: 9200, desconto: 400 },
  /** pedido feito antes da regra continua com o preço que o cliente viu */
  desde: "2026-12-27T14:20:00Z",
} as const;

type Lugar = { cidade?: string | null; bairro?: string | null };

/** Endereço de Angra ou Paraty: entra pela aba da região. */
export function ehAngraOuParaty(e: Lugar): boolean {
  const regiao = regiaoDoEndereco(e);
  return regiao === "angra" || regiao === "paraty";
}

/** Entrega neste endereço paga o preço da região? Sem distância, só Paraty, que fica toda acima do limite. */
export function pagaPrecoDaRegiao(e: Lugar, km: number | null): boolean {
  if (!ehAngraOuParaty(e)) return false;
  return km == null ? regiaoDoEndereco(e) === "paraty" : Number(km) > PRECO_ANGRA_PARATY.acima_de_km;
}

/**
 * Entrega de um cliente que pode já ter cadastro: a distância do cadastro (conferida pela equipe) vale mais que a do mapa,
 * desde que o cadastro também seja da região.
 */
export function entregaPagaPrecoDaRegiao(cadastro: (Lugar & { distancia_km: number | null }) | null, endereco: Lugar, kmDoMapa: number | null): boolean {
  if (cadastro?.distancia_km != null && ehAngraOuParaty(cadastro)) return pagaPrecoDaRegiao(cadastro, cadastro.distancia_km);
  return pagaPrecoDaRegiao(endereco, kmDoMapa ?? cadastro?.distancia_km ?? null);
}

type ComLinha = ProdutoPreco & { linha: string; categoria?: string };
type Grupo = "acai" | "sorvete";

/** Só a caixa de 10 L de açaí ou sorvete tem preço da região. */
function grupoDoProduto(p: ComLinha): Grupo | null {
  if (Number(p.tamanho_litros) !== PRECO_ANGRA_PARATY.tamanho_litros) return null;
  return p.categoria === "acai" || p.categoria === "sorvete" ? p.categoria : null;
}

/** Preço do produto na região. Nunca fica abaixo do preço normal. */
export function precoNaRegiao(p: ComLinha): number {
  const grupo = grupoDoProduto(p);
  if (!grupo) return p.preco_centavos;
  return Math.max(p.preco_centavos, PRECO_ANGRA_PARATY[grupo][p.linha.toLowerCase().includes("tradicional") ? "tradicional" : "premium"]);
}

/** Troca os preços e as promoções por quantidade: na região valem só as daqui, para não somar com o desconto da tabela normal. */
export function precoAngraParaty<P extends ComLinha>(produtos: P[]): { produtos: P[]; regras: (RegraDesconto & { nome: string })[] } {
  const regra = (grupo: Grupo, nome: string) => ({
    nome,
    linha_ids: [...new Set(produtos.filter((p) => grupoDoProduto(p) === grupo).map((p) => p.linha_id))],
    tamanho_litros: PRECO_ANGRA_PARATY.tamanho_litros,
    qtd_minima: PRECO_ANGRA_PARATY.qtd_minima,
    tipo: "valor_por_caixa" as const,
    valor: PRECO_ANGRA_PARATY[grupo].desconto,
    aplica_em: "todas" as const,
    ativa: true,
  });
  return {
    produtos: produtos.map((p) => ({ ...p, preco_centavos: precoNaRegiao(p) })),
    regras: [regra("acai", "Açaí em Angra e Paraty"), regra("sorvete", "Sorvete em Angra e Paraty")].filter((r) => r.linha_ids.length),
  };
}

/** Linha da observação do pedido, para a equipe saber por que o preço é outro. */
export const NOTA_PRECO_REGIAO = "📍 Preço de Angra e Paraty nas caixas de 10 L (acima de 74 km).";
export const NOTA_CONFERIR_DISTANCIA = "📍 Conferir a distância: em Angra, acima de 74 km, as caixas de 10 L têm o preço da região.";
