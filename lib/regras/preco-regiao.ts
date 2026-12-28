import type { ProdutoPreco, RegraDesconto } from "./pedido";
import { regiaoDoEndereco } from "./regioes";

/** Regiões com tabela de preços própria. */
export const REGIOES_DE_PRECO = ["angra_paraty", "paracambi"] as const;
export type RegiaoDePreco = (typeof REGIOES_DE_PRECO)[number];

type Grupo = "acai" | "sorvete";
type Tabela = {
  nome: string;
  pergunta: string;
  /** aba do catálogo em que o cliente faz o cadastro antes de ver os preços */
  pagina: string;
  /** artes que o robô manda e a equipe baixa: mudou preço aqui, troque as duas */
  artes: Record<Grupo, string>;
  /** só vale acima desta distância da loja; null = vale na região inteira */
  acima_de_km: number | null;
  /** Caixa de 10 L. `premium`: no açaí é o mesclado; no sorvete, a linha premium e o creme americano. null = preço normal. */
  precos: Record<Grupo, { tradicional: number; premium: number } | null>;
  /** a menos em cada caixa de 10 L, a partir de QTD_MINIMA caixas */
  desconto: Record<Grupo, number>;
  /** pedido feito antes da regra continua com o preço que o cliente viu */
  desde: string;
  /** linha da observação do pedido, para a equipe saber por que o preço é outro */
  nota: string;
};

const TAMANHO_LITROS = 10;
/** Sabores somados; açaí e sorvete contam separado. */
const QTD_MINIMA = 10;

/** Regras do dono (27/12/2026): na entrega nestas regiões, as caixas de 10 L têm preço e desconto próprios. */
export const TABELAS_DE_PRECO: Record<RegiaoDePreco, Tabela> = {
  angra_paraty: {
    nome: "Angra e Paraty",
    pergunta: "É de Angra ou Paraty?",
    pagina: "/pedir/angra",
    artes: { acai: "/catalogo/tabela-acai-angra-paraty.png", sorvete: "/catalogo/tabela-sorvetes-angra-paraty.png" },
    acima_de_km: 74,
    precos: { acai: { tradicional: 10000, premium: 10400 }, sorvete: { tradicional: 9000, premium: 9200 } },
    desconto: { acai: 300, sorvete: 400 },
    desde: "2026-12-27T14:20:00Z",
    nota: "📍 Preço de Angra e Paraty nas caixas de 10 L (acima de 74 km).",
  },
  paracambi: {
    nome: "Paracambi e região",
    pergunta: "É de Paracambi ou região?",
    pagina: "/pedir/paracambi",
    artes: { acai: "/catalogo/tabela-acai-paracambi.png", sorvete: "/catalogo/tabela-sorvetes-paracambi.png" },
    acima_de_km: null,
    precos: { acai: null, sorvete: { tradicional: 8400, premium: 8800 } },
    desconto: { acai: 200, sorvete: 200 },
    desde: "2026-12-28T01:00:00Z",
    nota: "📍 Preço de Paracambi e região nas caixas de 10 L.",
  },
};

/** Cidades que pagam a tabela de Paracambi. Seropédica fica na tabela normal. */
const CIDADES_PARACAMBI = /\b(paracambi|japeri|paulo de frontin|mendes)\b/;

type Lugar = { cidade?: string | null; bairro?: string | null };

const limpar = (t: string | null | undefined) => (t ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

/** O endereço é de uma região com tabela própria? (Se o preço vale mesmo, quem diz é tabelaDaEntrega.) */
export function regiaoDePreco(e: Lugar): RegiaoDePreco | null {
  if (CIDADES_PARACAMBI.test(limpar(e.cidade))) return "paracambi";
  const regiao = regiaoDoEndereco(e);
  if (regiao === "angra" || regiao === "paraty") return "angra_paraty";
  // cidade em branco ou trocada ("RJ") e Paracambi escrito no bairro
  return !regiaoDoEndereco({ cidade: e.cidade }) && /\bparacambi\b/.test(limpar(e.bairro)) ? "paracambi" : null;
}

/** Tabela que a entrega neste endereço paga; null = preço normal. Sem distância, Angra fica no normal e Paraty não, porque fica toda acima do limite. */
export function tabelaDaEntrega(e: Lugar, km: number | null): RegiaoDePreco | null {
  const regiao = regiaoDePreco(e);
  if (!regiao) return null;
  const limite = TABELAS_DE_PRECO[regiao].acima_de_km;
  if (limite == null) return regiao;
  return (km == null ? regiaoDoEndereco(e) === "paraty" : Number(km) > limite) ? regiao : null;
}

/**
 * Entrega de um cliente que pode já ter cadastro: a distância do cadastro (conferida pela equipe) vale mais que a do mapa,
 * desde que o cadastro também seja de uma dessas regiões.
 */
export function tabelaDaEntregaComCadastro(cadastro: (Lugar & { distancia_km: number | null }) | null, endereco: Lugar, kmDoMapa: number | null): RegiaoDePreco | null {
  if (cadastro?.distancia_km != null && regiaoDePreco(cadastro)) return tabelaDaEntrega(cadastro, cadastro.distancia_km);
  return tabelaDaEntrega(endereco, kmDoMapa ?? cadastro?.distancia_km ?? null);
}

/** Tabela de um pedido que já existe, pelo endereço do cadastro. Pedido de antes da regra fica no preço normal. */
export function tabelaDoPedido(p: Lugar & { distancia_km: number | null }, criadoEm: string | Date): RegiaoDePreco | null {
  const regiao = tabelaDaEntrega(p, p.distancia_km);
  return regiao && new Date(criadoEm) >= new Date(TABELAS_DE_PRECO[regiao].desde) ? regiao : null;
}

type ComLinha = ProdutoPreco & { linha: string; categoria?: string };

/** Só a caixa de 10 L de açaí ou sorvete tem preço da região. */
function grupoDoProduto(p: ComLinha): Grupo | null {
  if (Number(p.tamanho_litros) !== TAMANHO_LITROS) return null;
  return p.categoria === "acai" || p.categoria === "sorvete" ? p.categoria : null;
}

/** Preço do produto na região. Nunca fica abaixo do preço normal. */
function precoNaRegiao(p: ComLinha, regiao: RegiaoDePreco): number {
  const grupo = grupoDoProduto(p);
  const precos = grupo && TABELAS_DE_PRECO[regiao].precos[grupo];
  return precos ? Math.max(p.preco_centavos, precos[p.linha.toLowerCase().includes("tradicional") ? "tradicional" : "premium"]) : p.preco_centavos;
}

/** Troca os preços e as promoções por quantidade: na região valem só as daqui, para não somar com o desconto da tabela normal. */
export function aplicarTabela<P extends ComLinha>(regiao: RegiaoDePreco, produtos: P[]): { produtos: P[]; regras: (RegraDesconto & { nome: string })[] } {
  const { nome, desconto } = TABELAS_DE_PRECO[regiao];
  const regra = (grupo: Grupo, titulo: string) => ({
    nome: `${titulo} em ${nome}`,
    linha_ids: [...new Set(produtos.filter((p) => grupoDoProduto(p) === grupo).map((p) => p.linha_id))],
    tamanho_litros: TAMANHO_LITROS,
    qtd_minima: QTD_MINIMA,
    tipo: "valor_por_caixa" as const,
    valor: desconto[grupo],
    aplica_em: "todas" as const,
    ativa: true,
  });
  return {
    produtos: produtos.map((p) => ({ ...p, preco_centavos: precoNaRegiao(p, regiao) })),
    regras: [regra("acai", "Açaí"), regra("sorvete", "Sorvete")].filter((r) => r.linha_ids.length),
  };
}

export const NOTA_CONFERIR_DISTANCIA = "📍 Conferir a distância: em Angra, acima de 74 km, as caixas de 10 L têm o preço da região.";
