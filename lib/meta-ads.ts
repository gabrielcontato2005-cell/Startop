import "server-only";
import type { InfoAnuncio, LinhaInsight } from "./regras/trafego";

// Leitura das contas de anúncios pela Marketing API (só leitura: o painel nunca cria, pausa nem muda verba).
// Liga quando META_ADS_TOKEN está na Vercel: token de usuário do sistema com a permissão ads_read.
// Contas em META_ADS_CONTAS, separadas por vírgula, com nome opcional: "Distribuidora StarTop=968637145589874,Outra=1982960025220784".
// Conta de outro portfólio pode ter token próprio em META_ADS_TOKEN_<id da conta>.

export type Conta = { id: string; nome: string };

// conta "01" é a ligada ao Instagram @distribuidora_startopcostav e à Página StartopCostaverde
const CONTAS_PADRAO = "Distribuidora StarTop=968637145589874";

export function contasAnuncios(): Conta[] {
  const lista = process.env.META_ADS_CONTAS ?? process.env.META_AD_ACCOUNT_ID ?? CONTAS_PADRAO;
  return lista
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean)
    .map((item) => {
      const [nome, id] = item.includes("=") ? item.split("=") : [null, item];
      const limpo = id.trim().replace(/^act_/, "");
      return { id: limpo, nome: nome?.trim() || limpo };
    })
    .filter((c) => /^\d+$/.test(c.id));
}

export function tokenDaConta(id: string) {
  return process.env[`META_ADS_TOKEN_${id}`] ?? process.env.META_ADS_TOKEN;
}

export function marketingApiAtiva() {
  return contasAnuncios().some((c) => Boolean(tokenDaConta(c.id)));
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

async function lerConta(conta: Conta, periodo: Periodo) {
  const token = tokenDaConta(conta.id);
  if (!token) throw new Error("sem token");
  const versao = process.env.META_API_VERSION ?? "v26.0";
  const base = `https://graph.facebook.com/${versao}/act_${conta.id}`;
  const preset = PERIODOS.find((p) => p.valor === periodo)?.preset ?? "today";
  const t = `access_token=${encodeURIComponent(token)}`;
  const urlInsights = `${base}/insights?level=ad&date_preset=${preset}&limit=200&fields=${CAMPOS_INSIGHTS}&${t}`;
  const urlAnuncios = `${base}/ads?limit=200&fields=${encodeURIComponent("id,effective_status,creative{thumbnail_url,image_url,video_id,object_type}")}&${t}`;
  const [linhas, anuncios] = await Promise.all([
    buscarTudo<LinhaInsight>(urlInsights),
    buscarTudo<{ id: string; effective_status?: string; creative?: { thumbnail_url?: string; image_url?: string; video_id?: string; object_type?: string } }>(
      urlAnuncios,
    ).catch(() => []),
  ]);
  return { linhas: linhas.map((l) => ({ ...l, conta: conta.id })), anuncios };
}

/** Período anterior (para o "vs período anterior"): só os números por anúncio, sem miniaturas. Falha vira lista vazia. */
export async function lerAnterior(contas: Conta[], intervalo: { since: string; until: string } | null): Promise<LinhaInsight[]> {
  if (!intervalo) return [];
  const versao = process.env.META_API_VERSION ?? "v26.0";
  const tr = encodeURIComponent(JSON.stringify(intervalo));
  const listas = await Promise.all(
    contas.map((c) => {
      const token = tokenDaConta(c.id);
      if (!token) return Promise.resolve([] as LinhaInsight[]);
      const url = `https://graph.facebook.com/${versao}/act_${c.id}/insights?level=ad&time_range=${tr}&limit=200&fields=${CAMPOS_INSIGHTS}&access_token=${encodeURIComponent(token)}`;
      return buscarTudo<LinhaInsight>(url).catch(() => [] as LinhaInsight[]);
    }),
  );
  return listas.flat();
}

/** Lê as contas pedidas (uma ou todas). Conta que falhar não derruba as outras: vai para `falhas`. */
export async function lerTrafego(
  contas: Conta[],
  periodo: Periodo,
): Promise<{ linhas: LinhaInsight[]; info: Map<string, InfoAnuncio>; falhas: { conta: Conta; erro: string }[] }> {
  const resultados = await Promise.allSettled(contas.map((c) => lerConta(c, periodo)));
  const linhas: LinhaInsight[] = [];
  const info = new Map<string, InfoAnuncio>();
  const falhas: { conta: Conta; erro: string }[] = [];
  resultados.forEach((r, i) => {
    if (r.status === "rejected") {
      falhas.push({ conta: contas[i], erro: r.reason instanceof Error ? r.reason.message : String(r.reason) });
      return;
    }
    linhas.push(...r.value.linhas);
    for (const a of r.value.anuncios) {
      info.set(a.id, {
        status: a.effective_status ?? "ACTIVE",
        miniatura: a.creative?.thumbnail_url ?? a.creative?.image_url ?? null,
        video: Boolean(a.creative?.video_id) || a.creative?.object_type === "VIDEO",
      });
    }
  });
  return { linhas, info, falhas };
}

export function linkGerenciador(conta: string, adId?: string) {
  return adId
    ? `https://adsmanager.facebook.com/adsmanager/manage/ads?act=${conta}&selected_ad_ids=${adId}`
    : `https://adsmanager.facebook.com/adsmanager/manage/campaigns?act=${conta}`;
}
