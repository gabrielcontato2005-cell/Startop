// Regiões das rotas de entrega: cada endereço cai em uma região, e cada região vira uma rota do dia.
// Lugar perto entra na rota da região vizinha (Ibicuí vai com Mangaratiba). Regras puras, sem rede.
import { kmReta, ordenarParadas, trechosEstimados, type Ponto } from "./rota-dia";

export type RegiaoId = "itaguai" | "mangaratiba" | "angra" | "paraty" | "zona_oeste" | "seropedica";
/** "outras" = endereço que não deu para reconhecer: a equipe confere o cadastro. */
export type RegiaoRota = RegiaoId | "outras";

/** Na ordem da estrada, saindo de Itaguaí pela Costa Verde; depois o lado do Rio. */
export const REGIOES: { id: RegiaoId; nome: string; centro: Ponto }[] = [
  { id: "itaguai", nome: "Itaguaí", centro: { lat: -22.8636, lng: -43.7756 } },
  { id: "mangaratiba", nome: "Mangaratiba", centro: { lat: -22.9594, lng: -44.0406 } },
  { id: "angra", nome: "Angra dos Reis", centro: { lat: -23.0067, lng: -44.3181 } },
  { id: "paraty", nome: "Paraty", centro: { lat: -23.2178, lng: -44.7131 } },
  { id: "zona_oeste", nome: "Zona Oeste do Rio", centro: { lat: -22.9035, lng: -43.5617 } },
  { id: "seropedica", nome: "Seropédica e Paracambi", centro: { lat: -22.7439, lng: -43.7075 } },
];

export const ORDEM_REGIOES: RegiaoRota[] = [...REGIOES.map((r) => r.id), "outras"];

export function nomeRegiao(id: RegiaoRota): string {
  return REGIOES.find((r) => r.id === id)?.nome ?? "Sem região";
}

export function ehRegiao(texto: string): texto is RegiaoRota {
  return (ORDEM_REGIOES as string[]).includes(texto);
}

const limpar = (t: string | null | undefined) =>
  ` ${(t ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()} `;

type Lista = [RegiaoId, string[]][];

/** Lugares que mandam mais que a cidade do cadastro, porque ficam no caminho de outra rota ou vêm com a cidade trocada. */
const LUGARES_FORTES: Lista = [
  ["itaguai", ["coroa grande"]],
  ["mangaratiba", ["itacuruca", "muriqui", "ibicui", "conceicao de jacarei", "praia do saco"]],
  ["angra", ["mambucaba"]],
];

const CIDADES: Lista = [
  ["itaguai", ["itaguai"]],
  ["mangaratiba", ["mangaratiba"]],
  ["angra", ["angra dos reis", "angra"]],
  ["paraty", ["paraty", "parati"]],
  ["seropedica", ["seropedica", "paracambi"]],
];

/** Bairros usados só quando a cidade não ajuda (em branco, "RJ"...). */
const BAIRROS: Lista = [
  ["itaguai", ["amendoeira", "chapero", "ibirapitanga", "vila geny", "monte serrat", "brisamar", "engenho"]],
  ["mangaratiba", ["sahy", "junqueira"]],
  ["angra", ["jacuecanga", "jacuacanga", "monsuaba", "japuiba", "frade", "camorim", "lambicada", "bracui", "pereque"]],
  ["zona_oeste", ["campo grande", "santa cruz", "bangu", "inhoaiba", "sepetiba", "guaratiba", "paciencia", "cosmos"]],
];

const achar = (texto: string, lista: Lista) => lista.find(([, nomes]) => nomes.some((n) => texto.includes(` ${n} `)))?.[0] ?? null;

/** Longe demais do centro de qualquer região (linha reta): melhor a equipe conferir do que chutar a rota. */
const KM_MAX_DO_CENTRO = 30;

/**
 * Região do endereço. Primeiro o lugar e a cidade escritos no cadastro; se não der, o ponto no mapa.
 * null = não reconhecido.
 */
export function regiaoDoEndereco(e: { cidade?: string | null; bairro?: string | null }, ponto?: Ponto | null): RegiaoId | null {
  const cidade = limpar(e.cidade);
  const bairro = limpar(e.bairro);
  const peloTexto =
    achar(bairro, LUGARES_FORTES) ??
    achar(cidade, LUGARES_FORTES) ??
    achar(cidade, CIDADES) ??
    achar(bairro, CIDADES) ??
    achar(bairro, BAIRROS) ??
    achar(cidade, BAIRROS);
  if (peloTexto) return peloTexto;
  if (!ponto) return null;
  const [perto] = REGIOES.map((r) => ({ id: r.id, km: kmReta(ponto, r.centro) })).sort((a, b) => a.km - b.km);
  return perto.km <= KM_MAX_DO_CENTRO ? perto.id : null;
}

/** Cidade para procurar no mapa: cadastro com cidade em branco ou trocada ("RJ", "Rio de Janeiro") usa a da região. */
export function cidadeParaMapa(cidade: string | null | undefined, regiao: RegiaoRota): string {
  if (achar(limpar(cidade), CIDADES)) return cidade!;
  return regiao === "itaguai" || regiao === "mangaratiba" || regiao === "angra" || regiao === "paraty" ? nomeRegiao(regiao) : (cidade ?? "");
}

/** Mambucaba fica a uns 35 km do centro de Angra: além disso o mapa achou uma rua com o mesmo nome em outra cidade. */
const KM_MAX_NA_REGIAO = 45;

/** O ponto achado no mapa combina com a região do cadastro? */
export function pontoNaRegiao(ponto: Ponto, regiao: RegiaoRota): boolean {
  const centro = REGIOES.find((r) => r.id === regiao)?.centro;
  return !centro || kmReta(ponto, centro) <= KM_MAX_NA_REGIAO;
}

export type GrupoRota = { regiao: RegiaoRota; pontos: Ponto[]; minutosParado: number };
export type Juncao = { regioes: RegiaoRota[]; km: number; kmSeparadas: number; minutos: number };

/** Km e minutos estimados de uma rota que sai da loja, passa em todos os pontos e volta. */
export function estimarRota(origem: Ponto, pontos: Ponto[], minutosParado: number): { km: number; minutos: number } {
  const ordem = ordenarParadas(origem, pontos).map((i) => pontos[i]);
  const trechos = trechosEstimados(origem, ordem, true);
  return { km: trechos.reduce((s, t) => s + t.km, 0), minutos: trechos.reduce((s, t) => s + t.minutos, 0) + minutosParado };
}

/**
 * Pares de rotas que valem a pena juntar no mesmo dia: cabem no expediente e economizam pelo menos 15% de estrada.
 * Regiões para lados opostos não entram, porque juntar não economiza nada.
 */
export function rotasParaJuntar(origem: Ponto, grupos: GrupoRota[], minutosDisponiveis: number): Juncao[] {
  const boas: Juncao[] = [];
  const validos = grupos.filter((g) => g.regiao !== "outras" && g.pontos.length);
  for (let a = 0; a < validos.length; a++) {
    for (let b = a + 1; b < validos.length; b++) {
      const [x, y] = [validos[a], validos[b]];
      const juntas = estimarRota(origem, [...x.pontos, ...y.pontos], x.minutosParado + y.minutosParado);
      const kmSeparadas = estimarRota(origem, x.pontos, 0).km + estimarRota(origem, y.pontos, 0).km;
      if (juntas.minutos <= minutosDisponiveis && juntas.km <= kmSeparadas * 0.85) {
        boas.push({ regioes: [x.regiao, y.regiao], km: juntas.km, kmSeparadas, minutos: juntas.minutos });
      }
    }
  }
  return boas.sort((p, q) => q.kmSeparadas - q.km - (p.kmSeparadas - p.km));
}
