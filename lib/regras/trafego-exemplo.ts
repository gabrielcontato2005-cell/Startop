import type { Acao, InfoAnuncio, LinhaInsight } from "./trafego";

// Dados de exemplo para o painel de tráfego abrir antes do token da Meta estar na Vercel (e em ?exemplo=1).
// Números inventados, mas no tamanho de uma conta pequena como a da StarTop.

type Base = {
  id: string;
  nome: string;
  conjunto: string;
  campanhaId: string;
  campanha: string;
  objetivo: string;
  meta: string;
  gasto: number;
  impressoes: number;
  freq: number;
  cliques: number;
  lpv?: number;
  resultado?: [string, number];
  extra?: [string, number][];
  video?: [number, number, number, number, number, number]; // 3s, p25, p50, p75, p100, thruplay
  status?: string;
};

const BASES: Base[] = [
  { id: "900000000000001", nome: "Reel dono com a casquinha", conjunto: "Lojistas RJ aberto", campanhaId: "800000000000001", campanha: "atacado_leads_rj", objetivo: "OUTCOME_LEADS", meta: "OFFSITE_CONVERSIONS", gasto: 84.3, impressoes: 9400, freq: 1.6, cliques: 151, lpv: 122, resultado: ["lead", 14], video: [3100, 2200, 1300, 800, 430, 1150] },
  { id: "900000000000002", nome: "Foto caixas linha premium", conjunto: "Lojistas RJ aberto", campanhaId: "800000000000001", campanha: "atacado_leads_rj", objetivo: "OUTCOME_LEADS", meta: "OFFSITE_CONVERSIONS", gasto: 61.9, impressoes: 8100, freq: 1.5, cliques: 72, lpv: 49, resultado: ["lead", 4] },
  { id: "900000000000003", nome: "Reel entrega 24h", conjunto: "Lojistas RJ aberto", campanhaId: "800000000000001", campanha: "atacado_leads_rj", objetivo: "OUTCOME_LEADS", meta: "OFFSITE_CONVERSIONS", gasto: 38.5, impressoes: 6900, freq: 1.4, cliques: 41, lpv: 30, resultado: ["lead", 0], video: [1150, 700, 380, 190, 90, 320] },
  { id: "900000000000004", nome: "Reel fábrica por dentro", conjunto: "Lojistas RJ", campanhaId: "800000000000002", campanha: "startop_perfil_ig", objetivo: "OUTCOME_TRAFFIC", meta: "PROFILE_VISIT", gasto: 25, impressoes: 5200, freq: 1.3, cliques: 88, resultado: ["instagram_profile_visit", 41], video: [1900, 1300, 820, 520, 300, 700] },
  { id: "900000000000005", nome: "Reel sabores do verão", conjunto: "Lojistas RJ", campanhaId: "800000000000002", campanha: "startop_perfil_ig", objetivo: "OUTCOME_TRAFFIC", meta: "PROFILE_VISIT", gasto: 22.4, impressoes: 4700, freq: 1.2, cliques: 39, resultado: ["instagram_profile_visit", 17], video: [900, 560, 300, 160, 80, 260] },
  { id: "900000000000006", nome: "Bastidor da fábrica", conjunto: "Itaguaí 15 km", campanhaId: "800000000000003", campanha: "startop_seguidores", objetivo: "OUTCOME_ENGAGEMENT", meta: "POST_ENGAGEMENT", gasto: 30, impressoes: 11800, freq: 2.1, cliques: 60, resultado: ["post_engagement", 690], extra: [["onsite_conversion.follow", 58]], video: [4300, 3100, 2000, 1300, 760, 1800] },
  { id: "900000000000007", nome: "Carrossel sabores", conjunto: "Itaguaí 15 km", campanhaId: "800000000000003", campanha: "startop_seguidores", objetivo: "OUTCOME_ENGAGEMENT", meta: "POST_ENGAGEMENT", gasto: 30, impressoes: 9900, freq: 3.6, cliques: 31, resultado: ["post_engagement", 210], extra: [["onsite_conversion.follow", 9]] },
  { id: "900000000000008", nome: "Reel açaí na tigela 1kg", conjunto: "Costa Verde", campanhaId: "800000000000004", campanha: "startop_reconhecimento", objetivo: "OUTCOME_AWARENESS", meta: "REACH", gasto: 20, impressoes: 16500, freq: 1.9, cliques: 40, video: [3600, 2300, 1400, 900, 520, 1300] },
  { id: "900000000000009", nome: "Combo família delivery", conjunto: "Loja Itaguaí 6 km", campanhaId: "800000000000005", campanha: "loja_vendas_delivery", objetivo: "OUTCOME_SALES", meta: "OFFSITE_CONVERSIONS", gasto: 72, impressoes: 10400, freq: 1.8, cliques: 190, lpv: 160, resultado: ["purchase", 11] },
  { id: "900000000000010", nome: "Promo 2 por 1 terça", conjunto: "Loja Itaguaí 6 km", campanhaId: "800000000000005", campanha: "loja_vendas_delivery", objetivo: "OUTCOME_SALES", meta: "OFFSITE_CONVERSIONS", gasto: 55, impressoes: 7600, freq: 1.7, cliques: 64, lpv: 38, resultado: ["purchase", 2], status: "PAUSED" },
];

const FATOR = { hoje: 0.18, ontem: 0.2, "7d": 1, "30d": 3.4, tudo: 4.1 } as const;

const ac = (t: string, v: number): Acao => ({ action_type: t, value: String(Math.round(v)) });

export function exemploTrafego(periodo: keyof typeof FATOR): { linhas: LinhaInsight[]; info: Map<string, InfoAnuncio> } {
  const f = FATOR[periodo] ?? 1;
  const info = new Map<string, InfoAnuncio>();
  const linhas = BASES.map((b): LinhaInsight => {
    info.set(b.id, { status: b.status ?? "ACTIVE", miniatura: null, video: Boolean(b.video) });
    const imp = b.impressoes * f;
    const alcance = imp / b.freq;
    const acoes: Acao[] = [ac("link_click", b.cliques * f)];
    if (b.lpv) acoes.push(ac("landing_page_view", b.lpv * f));
    if (b.resultado) acoes.push(ac(b.resultado[0], b.resultado[1] * f));
    for (const [t, v] of b.extra ?? []) acoes.push(ac(t, v * f));
    if (b.video) acoes.push(ac("video_view", b.video[0] * f));
    const v = (i: number) => (b.video ? [ac("video_view", b.video[i] * f)] : undefined);
    return {
      ad_id: b.id,
      ad_name: b.nome,
      adset_name: b.conjunto,
      campaign_id: b.campanhaId,
      campaign_name: b.campanha,
      objective: b.objetivo,
      optimization_goal: b.meta,
      spend: (b.gasto * f).toFixed(2),
      impressions: String(Math.round(imp)),
      reach: String(Math.round(alcance)),
      frequency: b.freq.toFixed(2),
      cpm: ((b.gasto / b.impressoes) * 1000).toFixed(2),
      inline_link_clicks: String(Math.round(b.cliques * f)),
      inline_link_click_ctr: ((100 * b.cliques) / b.impressoes).toFixed(3),
      actions: acoes,
      video_p25_watched_actions: v(1),
      video_p50_watched_actions: v(2),
      video_p75_watched_actions: v(3),
      video_p100_watched_actions: v(4),
      video_thruplay_watched_actions: v(5),
    };
  });
  return { linhas, info };
}

/** Leads de exemplo ligados aos anúncios de leads (utm_content = id do anúncio). */
export const LEADS_EXEMPLO = [
  { origem: "atacado", nome: "Rafaela · Açaí da Praça", temperatura: "quente", utm_content: "900000000000001", minutos: 3 },
  { origem: "atacado", nome: "Marcos · Gelato Mangaratiba", temperatura: "quente", utm_content: "900000000000001", minutos: 21 },
  { origem: "atacado", nome: "Juliana · Point do Açaí", temperatura: "morno", utm_content: "900000000000002", minutos: 48 },
  { origem: "atacado", nome: "Tiago · Açaí do Porto", temperatura: "quente", utm_content: null, minutos: 75 },
  { origem: "atacado", nome: "Bruno · Sorveteria Central", temperatura: "quente", utm_content: "900000000000001", minutos: 130 },
  { origem: "atacado", nome: "Carla · Açaí Express", temperatura: "frio", utm_content: "900000000000002", minutos: 190 },
] as const;

export function leadsDeExemplo(agora = Date.now()) {
  return LEADS_EXEMPLO.map((l) => ({ ...l, utm_campaign: null, criado_em: new Date(agora - l.minutos * 60000).toISOString() }));
}

/** Período anterior de exemplo: os mesmos anúncios com um pouco menos de verba e de resultado. */
export function exemploAnterior(periodo: keyof typeof FATOR): LinhaInsight[] {
  const escala = (v: string | undefined, f: number) => (v == null ? v : String(Math.round(Number(v) * f * 100) / 100));
  return exemploTrafego(periodo).linhas.map((l, i) => {
    const f = 0.78 + (i % 4) * 0.09;
    return {
      ...l,
      spend: escala(l.spend, 0.9),
      impressions: escala(l.impressions, 0.9),
      reach: escala(l.reach, 0.9),
      inline_link_clicks: escala(l.inline_link_clicks, f),
      actions: l.actions?.map((a) => ({ ...a, value: escala(a.value, f) ?? a.value })),
    };
  });
}
