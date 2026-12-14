// Regras do painel de tráfego (Meta Ads): o que conta como resultado em cada objetivo, métricas de vídeo
// e o veredito de cada anúncio (escalar, manter, pausar...). Funções puras, testadas em tests/regras/trafego.test.ts.

export type Acao = { action_type: string; value: string };

/** Uma linha do relatório de insights da Marketing API no nível de anúncio (só os campos que o painel usa). */
export type LinhaInsight = {
  /** id da conta de anúncios (o painel preenche; não vem da Meta) */
  conta?: string;
  ad_id: string;
  ad_name: string;
  adset_name?: string;
  campaign_id: string;
  campaign_name: string;
  objective?: string;
  optimization_goal?: string;
  spend?: string;
  impressions?: string;
  reach?: string;
  frequency?: string;
  cpm?: string;
  inline_link_clicks?: string;
  inline_link_click_ctr?: string;
  estimated_ad_recallers?: string;
  actions?: Acao[];
  video_thruplay_watched_actions?: Acao[];
  video_p25_watched_actions?: Acao[];
  video_p50_watched_actions?: Acao[];
  video_p75_watched_actions?: Acao[];
  video_p100_watched_actions?: Acao[];
};

export type InfoAnuncio = { status: string; miniatura: string | null; video: boolean };

export type Segmento = "vendas" | "leads" | "trafego" | "engajamento" | "reconhecimento" | "app";

export const SEGMENTOS: { id: Segmento; rotulo: string; emoji: string; pergunta: string }[] = [
  { id: "vendas", rotulo: "Vendas", emoji: "💰", pergunta: "Qual anúncio vende mais barato?" },
  { id: "leads", rotulo: "Leads", emoji: "📋", pergunta: "Qual anúncio traz lead quente mais barato?" },
  { id: "trafego", rotulo: "Tráfego e perfil", emoji: "👆", pergunta: "Qual anúncio leva gente ao site ou ao perfil mais barato?" },
  { id: "engajamento", rotulo: "Seguidores e engajamento", emoji: "❤️", pergunta: "Qual anúncio gera interação e seguidor mais barato?" },
  { id: "reconhecimento", rotulo: "Reconhecimento", emoji: "📣", pergunta: "Qual anúncio alcança mais gente por real?" },
  { id: "app", rotulo: "App", emoji: "📱", pergunta: "Qual anúncio instala o app mais barato?" },
];

export function segmentoDoObjetivo(objetivo: string | undefined): Segmento {
  switch ((objetivo ?? "").toUpperCase()) {
    case "OUTCOME_SALES":
    case "CONVERSIONS":
    case "PRODUCT_CATALOG_SALES":
      return "vendas";
    case "OUTCOME_LEADS":
    case "LEAD_GENERATION":
      return "leads";
    case "OUTCOME_ENGAGEMENT":
    case "POST_ENGAGEMENT":
    case "PAGE_LIKES":
    case "MESSAGES":
    case "VIDEO_VIEWS":
      return "engajamento";
    case "OUTCOME_AWARENESS":
    case "BRAND_AWARENESS":
    case "REACH":
      return "reconhecimento";
    case "OUTCOME_APP_PROMOTION":
    case "APP_INSTALLS":
      return "app";
    default:
      return "trafego";
  }
}

const num = (v: string | number | undefined | null) => {
  const n = Number(v ?? 0);
  return Number.isFinite(n) ? n : 0;
};

/** Soma o primeiro tipo de ação da lista que existir (a Meta repete o mesmo lead em vários tipos; não somar todos). */
export function valorAcao(acoes: Acao[] | undefined, tipos: string[]): number {
  if (!acoes) return 0;
  for (const t of tipos) {
    const a = acoes.find((x) => x.action_type === t);
    if (a) return num(a.value);
  }
  return 0;
}

const TIPOS_LEAD = ["onsite_conversion.lead_grouped", "lead", "offsite_conversion.fb_pixel_lead", "onsite_web_lead"];
const TIPOS_COMPRA = ["purchase", "omni_purchase", "offsite_conversion.fb_pixel_purchase", "onsite_web_purchase"];
const TIPOS_SEGUIR = ["onsite_conversion.follow", "instagram_profile_follow", "follow", "like"];
const TIPOS_PERFIL = ["instagram_profile_visit", "ig_profile_visit", "onsite_conversion.profile_visit"];
const TIPOS_CONVERSA = ["onsite_conversion.messaging_conversation_started_7d"];

/** O que a campanha foi otimizada para conseguir, e quantos conseguiu. */
export function resultadoDaLinha(l: LinhaInsight): { nome: string; quantidade: number } {
  const seg = segmentoDoObjetivo(l.objective);
  const meta = (l.optimization_goal ?? "").toUpperCase();
  const a = l.actions;
  const de = (nome: string, quantidade: number) => ({ nome, quantidade });

  if (meta === "CONVERSATIONS") return de("conversas", valorAcao(a, TIPOS_CONVERSA));
  if (meta === "REACH") return de("pessoas alcançadas", num(l.reach));
  if (meta === "IMPRESSIONS") return de("impressões", num(l.impressions));
  if (meta === "AD_RECALL_LIFT") return de("lembrança do anúncio", num(l.estimated_ad_recallers));
  if (meta === "THRUPLAY") return de("ThruPlays", valorAcao(l.video_thruplay_watched_actions, ["video_view"]));
  if (meta === "PROFILE_VISIT" || meta === "VISIT_INSTAGRAM_PROFILE") {
    const visitas = valorAcao(a, TIPOS_PERFIL);
    return visitas ? de("visitas ao perfil", visitas) : de("cliques no link", num(l.inline_link_clicks));
  }
  if (meta === "LANDING_PAGE_VIEWS") return de("visualizações da página", valorAcao(a, ["landing_page_view", "omni_landing_page_view"]));
  if (meta === "LINK_CLICKS") return de("cliques no link", num(l.inline_link_clicks));
  if (meta === "PAGE_LIKES" || meta === "FOLLOWERS") return de("seguidores", valorAcao(a, TIPOS_SEGUIR));
  if (meta === "POST_ENGAGEMENT") return de("engajamentos", valorAcao(a, ["post_engagement", "page_engagement"]));
  if (meta === "APP_INSTALLS") return de("instalações", valorAcao(a, ["mobile_app_install", "app_install", "omni_app_install"]));

  switch (seg) {
    case "vendas":
      return de("compras", valorAcao(a, TIPOS_COMPRA));
    case "leads":
      return de("leads", valorAcao(a, TIPOS_LEAD));
    case "engajamento": {
      const seguidores = valorAcao(a, TIPOS_SEGUIR);
      return seguidores ? de("seguidores", seguidores) : de("engajamentos", valorAcao(a, ["post_engagement", "page_engagement"]));
    }
    case "reconhecimento":
      return de("pessoas alcançadas", num(l.reach));
    case "app":
      return de("instalações", valorAcao(a, ["mobile_app_install", "app_install", "omni_app_install"]));
    default:
      return de("cliques no link", num(l.inline_link_clicks));
  }
}

export type Video = { gancho: number; retencao: number[]; thruplay: number } | null;

/** Gancho = quem assistiu 3 s ÷ impressões. Retenção = % das impressões que chegaram a 25/50/75/100% do vídeo. */
export function metricasVideo(l: LinhaInsight): Video {
  const impressoes = num(l.impressions);
  const tres = valorAcao(l.actions, ["video_view"]);
  if (!impressoes || !tres) return null;
  const p = (x: Acao[] | undefined) => valorAcao(x, ["video_view"]) / impressoes;
  return {
    gancho: tres / impressoes,
    retencao: [p(l.video_p25_watched_actions), p(l.video_p50_watched_actions), p(l.video_p75_watched_actions), p(l.video_p100_watched_actions)],
    thruplay: valorAcao(l.video_thruplay_watched_actions, ["video_view"]),
  };
}

export type LeadsDoAnuncio = { total: number; quentes: number };

export type Anuncio = {
  id: string;
  conta: string;
  nome: string;
  conjunto: string;
  campanhaId: string;
  campanha: string;
  segmento: Segmento;
  status: string;
  miniatura: string | null;
  gasto: number;
  impressoes: number;
  alcance: number;
  frequencia: number;
  cpm: number;
  cliquesLink: number;
  ctrLink: number;
  visualizacoesPagina: number;
  resultado: string;
  resultados: number;
  custoPorResultado: number | null;
  video: Video;
  leads: LeadsDoAnuncio;
  custoPorLeadQuente: number | null;
};

export function montarAnuncio(l: LinhaInsight, info: InfoAnuncio | undefined, leads: LeadsDoAnuncio | undefined): Anuncio {
  const gasto = num(l.spend);
  const r = resultadoDaLinha(l);
  const ld = leads ?? { total: 0, quentes: 0 };
  return {
    id: l.ad_id,
    conta: l.conta ?? "",
    nome: l.ad_name,
    conjunto: l.adset_name ?? "",
    campanhaId: l.campaign_id,
    campanha: l.campaign_name,
    segmento: segmentoDoObjetivo(l.objective),
    status: info?.status ?? "ACTIVE",
    miniatura: info?.miniatura ?? null,
    gasto,
    impressoes: num(l.impressions),
    alcance: num(l.reach),
    frequencia: num(l.frequency),
    cpm: num(l.cpm),
    cliquesLink: num(l.inline_link_clicks),
    ctrLink: num(l.inline_link_click_ctr) / 100,
    visualizacoesPagina: valorAcao(l.actions, ["landing_page_view", "omni_landing_page_view"]),
    resultado: r.nome,
    resultados: r.quantidade,
    custoPorResultado: r.quantidade > 0 ? gasto / r.quantidade : null,
    video: metricasVideo(l),
    leads: ld,
    custoPorLeadQuente: ld.quentes > 0 ? gasto / ld.quentes : null,
  };
}

export type Veredito = {
  tipo: "escalar" | "manter" | "aprendendo" | "atencao" | "pausar";
  titulo: string;
  porque: string;
};

/** Gargalo do funil: o primeiro número ruim é onde mexer (gancho → clique → página). */
export function gargalo(a: Anuncio): string | null {
  if (a.impressoes < 500) return null;
  if (a.video && a.video.gancho < 0.25) return `gancho fraco: só ${pct(a.video.gancho)} assistem 3 s (bom é 25%+). Troque o começo do vídeo.`;
  if ((a.segmento === "leads" || a.segmento === "vendas" || a.segmento === "trafego") && a.ctrLink < 0.01)
    return `pouca gente clica: CTR ${pct(a.ctrLink, 2)} (bom é 1%+). Teste outra chamada ou oferta.`;
  if (a.cliquesLink >= 20 && a.visualizacoesPagina > 0 && a.visualizacoesPagina / a.cliquesLink < 0.7)
    return `${pct(1 - a.visualizacoesPagina / a.cliquesLink)} clicam e não esperam a página abrir. Página lenta?`;
  if (a.frequencia > 3) return `frequência ${a.frequencia.toFixed(1)}: o mesmo público já viu muitas vezes. Renove o criativo.`;
  return null;
}

/**
 * Veredito de um anúncio comparado com a média do segmento (mesmo objetivo).
 * Regras do playbook: não julgar antes de gastar ~2x o custo médio; pausar quem gastou 3x sem resultado ou custa
 * 2x a média com CTR baixo; escalar (+20%) quem tem 3+ resultados a 70% da média ou menos e frequência < 3.
 */
export function veredito(a: Anuncio, custoMedio: number | null): Veredito {
  const parado = a.status !== "ACTIVE";
  const ref = custoMedio ?? 0;
  const minimo = Math.max(ref * 2, 15);
  if (a.gasto < minimo && a.resultados < 3)
    return { tipo: "aprendendo", titulo: parado ? "Pouco dado" : "Aprendendo", porque: `gastou ${reais(a.gasto)}; espere chegar a ${reais(minimo)} antes de julgar.` };
  if (a.resultados === 0)
    return { tipo: "pausar", titulo: "Pausar", porque: `gastou ${reais(a.gasto)} e ainda não trouxe ${a.resultado}.` };
  const cpr = a.custoPorResultado ?? Infinity;
  if (ref > 0 && cpr > 2 * ref && (a.ctrLink < 0.01 || a.segmento === "reconhecimento" || a.segmento === "engajamento"))
    return { tipo: "pausar", titulo: "Pausar", porque: `custa ${custoTexto(cpr, a.resultado)}, mais que o dobro da média do objetivo.` };
  if (ref > 0 && a.resultados >= 3 && cpr <= 0.7 * ref && a.frequencia < 3)
    return {
      tipo: "escalar",
      titulo: "Escalar +20%",
      porque: `${custoTexto(cpr, a.resultado)}, ${pct(1 - cpr / ref)} mais barato que a média. Aumente 20% a cada 2-3 dias.`,
    };
  const g = gargalo(a);
  if (g) return { tipo: "atencao", titulo: "Ajustar", porque: g };
  return { tipo: "manter", titulo: "Manter", porque: `dentro da média do objetivo (${custoTexto(cpr, a.resultado)}).` };
}

export type ResumoSegmento = {
  segmento: Segmento;
  gasto: number;
  resultados: number;
  resultado: string;
  custoMedio: number | null;
  leads: LeadsDoAnuncio;
  anuncios: (Anuncio & { veredito: Veredito; nota: number })[];
};

/** Agrupa por objetivo, calcula a média do grupo, dá veredito e ordena do melhor para o pior. */
export function resumirPorSegmento(anuncios: Anuncio[]): ResumoSegmento[] {
  const grupos = new Map<Segmento, Anuncio[]>();
  for (const a of anuncios) grupos.set(a.segmento, [...(grupos.get(a.segmento) ?? []), a]);
  const saida: ResumoSegmento[] = [];
  for (const s of SEGMENTOS) {
    const lista = grupos.get(s.id);
    if (!lista?.length) continue;
    const gasto = soma(lista, (a) => a.gasto);
    const resultados = soma(lista, (a) => a.resultados);
    const custoMedio = resultados > 0 ? gasto / resultados : null;
    // nome do resultado mais comum do grupo
    const contagem = new Map<string, number>();
    for (const a of lista) contagem.set(a.resultado, (contagem.get(a.resultado) ?? 0) + a.gasto + 0.001);
    const resultado = [...contagem.entries()].sort((x, y) => y[1] - x[1])[0][0];
    const avaliados = lista.map((a) => ({ ...a, veredito: veredito(a, custoMedio), nota: nota(a, custoMedio) }));
    avaliados.sort((x, y) => y.nota - x.nota || y.gasto - x.gasto);
    saida.push({
      segmento: s.id,
      gasto,
      resultados,
      resultado,
      custoMedio,
      leads: { total: soma(lista, (a) => a.leads.total), quentes: soma(lista, (a) => a.leads.quentes) },
      anuncios: avaliados,
    });
  }
  return saida;
}

/**
 * Nota de 0 a 100 para ordenar: custo por resultado em relação à média (50 = na média), com bônus para lead quente
 * do formulário e desconto para quem tem pouco dado.
 */
export function nota(a: Anuncio, custoMedio: number | null): number {
  if (a.resultados === 0 || a.custoPorResultado == null) return a.gasto > 0 ? 5 : 0;
  const rel = custoMedio ? custoMedio / a.custoPorResultado : 1; // 2 = metade do custo médio
  let n = 50 * Math.min(rel, 2);
  if (a.leads.quentes > 0) n += Math.min(10, a.leads.quentes * 2);
  if (a.resultados < 3) n *= 0.7;
  return Math.max(0, Math.min(100, Math.round(n)));
}

/** Liga um lead do formulário a um anúncio pelo utm_content (id ou nome do anúncio) ou utm_campaign. */
export function chaveDoLead(utmContent: string | null, utmCampaign: string | null, anuncios: Pick<Anuncio, "id" | "nome" | "campanhaId" | "campanha">[]): string | null {
  const c = (utmContent ?? "").trim().toLowerCase();
  if (c) {
    const a = anuncios.find((x) => x.id === c || x.nome.trim().toLowerCase() === c);
    if (a) return a.id;
  }
  const camp = (utmCampaign ?? "").trim().toLowerCase();
  if (camp) {
    const daCampanha = anuncios.filter((x) => x.campanhaId === camp || x.campanha.trim().toLowerCase() === camp);
    if (daCampanha.length === 1) return daCampanha[0].id;
  }
  return null;
}

const soma = <T>(xs: T[], f: (x: T) => number) => xs.reduce((s, x) => s + f(x), 0);

export function reais(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return "—";
  return v.toLocaleString("pt-BR", { style: "currency", currency: "BRL", minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export function pct(v: number, casas = 0): string {
  if (!Number.isFinite(v)) return "—";
  return `${(v * 100).toLocaleString("pt-BR", { minimumFractionDigits: casas, maximumFractionDigits: casas })}%`;
}

export function compacto(v: number): string {
  return v.toLocaleString("pt-BR", { notation: v >= 10000 ? "compact" : "standard", maximumFractionDigits: 1 });
}

const POR_MIL = new Set(["pessoas alcançadas", "impressões"]);

/** Custo por resultado em texto: alcance e impressões ficam "por mil", o resto por unidade. */
export function custoTexto(custo: number | null, resultado: string): string {
  if (custo == null) return "—";
  return POR_MIL.has(resultado) ? `${reais(custo * 1000)} por mil ${resultado}` : `${reais(custo)} por ${singular(resultado)}`;
}

function singular(resultado: string): string {
  const s: Record<string, string> = {
    compras: "compra",
    leads: "lead",
    conversas: "conversa",
    "cliques no link": "clique",
    "visitas ao perfil": "visita ao perfil",
    "visualizações da página": "visualização da página",
    seguidores: "seguidor",
    engajamentos: "engajamento",
    "pessoas alcançadas": "pessoa alcançada",
    impressões: "impressão",
    instalações: "instalação",
    ThruPlays: "ThruPlay",
    "lembrança do anúncio": "pessoa que lembra",
  };
  return s[resultado] ?? resultado;
}

/**
 * Janela de datas (AAAA-MM-DD) do período anterior, no mesmo tamanho do atual, para comparar.
 * As janelas da Meta: hoje; ontem; últimos 7 e 30 dias terminam ontem. "tudo" não tem anterior.
 */
export function periodoAnterior(periodo: string, hoje: string): { since: string; until: string } | null {
  const d = (n: number) => {
    const x = new Date(`${hoje}T12:00:00Z`);
    x.setUTCDate(x.getUTCDate() + n);
    return x.toISOString().slice(0, 10);
  };
  switch (periodo) {
    case "hoje":
      return { since: d(-1), until: d(-1) };
    case "ontem":
      return { since: d(-2), until: d(-2) };
    case "7d":
      return { since: d(-14), until: d(-8) };
    case "30d":
      return { since: d(-60), until: d(-31) };
    default:
      return null;
  }
}

/** Variação relativa entre dois números (0,12 = +12%); null quando não há base para comparar. */
export function variacao(atual: number | null, anterior: number | null): number | null {
  if (atual == null || anterior == null || !Number.isFinite(atual) || !Number.isFinite(anterior) || anterior === 0) return null;
  return (atual - anterior) / anterior;
}
