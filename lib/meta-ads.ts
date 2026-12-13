import "server-only";
import type { InfoAnuncio, LinhaInsight } from "./regras/trafego";

// Leitura da conta de anúncios pela Marketing API (só leitura: o painel nunca cria, pausa nem muda verba).
// Liga quando META_ADS_TOKEN está na Vercel: token de usuário do sistema com a permissão ads_read.
// META_AD_ACCOUNT_ID é opcional (padrão: a conta da Ápice).

export const CONTA_PADRAO = "1611941112798004";

export function contaAnuncios() {
  return (process.env.META_AD_ACCOUNT_ID ?? CONTA_PADRAO).replace(/^act_/, "");
}

export function marketingApiAtiva() {
  return Boolean(process.env.META_ADS_TOKEN);
}

export const PERIODOS = [
  { valor: "hoje", rotulo: "Hoje", preset: "today" },
  { valor: "ontem", rotulo: "Ontem", preset: "yesterday" },
  { valor: "7d", rotulo: "7 dias", preset: "last_7d" },
  { valor: "30d", rotulo: "30 dias", preset: "last_30d" },
  { valor: "tudo", rotulo: "Tudo", preset: "maximum" },
] as const;
export type Periodo = (typeof PERIODOS)[number]["valor"];

const CAMPOS_INSIGHTS = [
  "ad_id",
  "ad_name",
  "adset_name",
  "campaign_id",
  "campaign_name",
  "objective",
  "optimization_goal",
  "spend",
  "impressions",
  "reach",
  "frequency",
  "cpm",
  "inline_link_clicks",
  "inline_link_click_ctr",
  "estimated_ad_recallers",
  "actions",
  "video_thruplay_watched_actions",
  "video_p25_watched_actions",
  "video_p50_watched_actions",
  "video_p75_watched_actions",
  "video_p100_watched_actions",
].join(",");

type Pagina<T> = { data: T[]; paging?: { next?: string } };

async function buscarTudo<T>(url: string, maxPaginas = 5): Promise<T[]> {
  const saida: T[] = [];
  let proxima: string | undefined = url;
  for (let i = 0; proxima && i < maxPaginas; i++) {
    const r: Response = await fetch(proxima, { cache: "no-store", signal: AbortSignal.timeout(15000) });
    const corpo = (await r.json().catch(() => ({}))) as Pagina<T> & { error?: { message?: string; code?: number } };
    if (!r.ok || corpo.error) {
      const msg = corpo.error?.message ?? `HTTP ${r.status}`;
      throw new Error(corpo.error?.code === 190 ? `token inválido ou vencido (${msg})` : msg);
    }
    saida.push(...corpo.data);
    proxima = corpo.paging?.next;
  }
  return saida;
}

export async function lerTrafego(periodo: Periodo): Promise<{ linhas: LinhaInsight[]; info: Map<string, InfoAnuncio> }> {
  const token = process.env.META_ADS_TOKEN;
  if (!token) throw new Error("META_ADS_TOKEN não configurado");
  const versao = process.env.META_API_VERSION ?? "v26.0";
  const base = `https://graph.facebook.com/${versao}/act_${contaAnuncios()}`;
  const preset = PERIODOS.find((p) => p.valor === periodo)?.preset ?? "today";
  const t = `access_token=${encodeURIComponent(token)}`;

  const urlInsights =
    `${base}/insights?level=ad&date_preset=${preset}&limit=200&fields=${CAMPOS_INSIGHTS}&${t}`;
  const urlAnuncios = `${base}/ads?limit=200&fields=${encodeURIComponent("id,effective_status,creative{thumbnail_url,image_url,video_id,object_type}")}&${t}`;

  const [linhas, anuncios] = await Promise.all([
    buscarTudo<LinhaInsight>(urlInsights),
    buscarTudo<{ id: string; effective_status?: string; creative?: { thumbnail_url?: string; image_url?: string; video_id?: string; object_type?: string } }>(
      urlAnuncios,
    ).catch(() => []),
  ]);
  const info = new Map<string, InfoAnuncio>();
  for (const a of anuncios) {
    info.set(a.id, {
      status: a.effective_status ?? "ACTIVE",
      miniatura: a.creative?.thumbnail_url ?? a.creative?.image_url ?? null,
      video: Boolean(a.creative?.video_id) || a.creative?.object_type === "VIDEO",
    });
  }
  return { linhas, info };
}

export function linkGerenciador(adId?: string) {
  const conta = contaAnuncios();
  return adId
    ? `https://adsmanager.facebook.com/adsmanager/manage/ads?act=${conta}&selected_ad_ids=${adId}`
    : `https://adsmanager.facebook.com/adsmanager/manage/campaigns?act=${conta}`;
}
