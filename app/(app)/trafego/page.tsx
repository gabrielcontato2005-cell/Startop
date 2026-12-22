import Link from "next/link";
import { consultar } from "@/lib/db";
import {
  PERIODOS,
  contasAnuncios,
  lerAnterior,
  lerTrafego,
  linkGerenciador,
  marketingApiAtiva,
  tokenDaConta,
  type Periodo,
} from "@/lib/meta-ads";
import { hojeSP, somarDias } from "@/lib/regras/horario";
import {
  SEGMENTOS,
  chaveDoLead,
  compacto,
  custoTexto,
  montarAnuncio,
  orcamentoPorCampanha,
  pct,
  periodoAnterior,
  reais,
  resumirPorSegmento,
  variacao,
  type Anuncio,
  type DecisaoOrcamento,
  type LeadsDoAnuncio,
  type LinhaInsight,
  type ResumoSegmento,
  type Segmento,
  type Veredito,
} from "@/lib/regras/trafego";
import { exemploAnterior, exemploTrafego, leadsDeExemplo } from "@/lib/regras/trafego-exemplo";
import { exigirDono } from "@/lib/sessao";
import AoVivo from "@/components/ao-vivo";

export const metadata = { title: "Tráfego ao vivo" };

type LeadAoVivo = {
  origem: "atacado";
  nome: string;
  temperatura: string;
  utm_content: string | null;
  utm_campaign: string | null;
  criado_em: string;
};

const inicioDoDia = (d: string) => new Date(`${d}T00:00:00-03:00`).toISOString();

function janela(periodo: Periodo): [string, string] {
  const hoje = hojeSP();
  const agora = new Date().toISOString();
  switch (periodo) {
    case "hoje":
      return [inicioDoDia(hoje), agora];
    case "ontem":
      return [inicioDoDia(somarDias(hoje, -1)), inicioDoDia(hoje)];
    case "7d":
      return [inicioDoDia(somarDias(hoje, -7)), agora];
    case "30d":
      return [inicioDoDia(somarDias(hoje, -30)), agora];
    default:
      return ["2000-01-01T00:00:00Z", agora];
  }
}

/** Datas que a Meta usa para cada período (os de 7 e 30 dias terminam ontem). */
function intervaloAtual(periodo: Periodo, hoje: string): [string, string] | null {
  switch (periodo) {
    case "hoje":
      return [hoje, hoje];
    case "ontem":
      return [somarDias(hoje, -1), somarDias(hoje, -1)];
    case "7d":
      return [somarDias(hoje, -7), somarDias(hoje, -1)];
    case "30d":
      return [somarDias(hoje, -30), somarDias(hoje, -1)];
    default:
      return null;
  }
}

// só os leads do atacado StarTop (o painel é da venda de açaí); se a migration não rodou, o painel abre vazio
async function leadsEntre(ini: string, fim: string): Promise<LeadAoVivo[]> {
  return consultar<LeadAoVivo>(
    `select 'atacado' as origem, nome, temperatura, utm_content, utm_campaign, criado_em
       from leads_atacado where criado_em >= $1 and criado_em < $2 order by criado_em desc limit 500`,
    [ini, fim],
  ).catch(() => []);
}

/** Datas (AAAA-MM-DD) das vendas do sistema que entram no período. */
function datasDasVendas(periodo: Periodo, hoje: string): [string, string] {
  switch (periodo) {
    case "hoje":
      return [hoje, hoje];
    case "ontem":
      return [somarDias(hoje, -1), somarDias(hoje, -1)];
    case "7d":
      return [somarDias(hoje, -7), hoje];
    case "30d":
      return [somarDias(hoje, -30), hoje];
    default:
      return ["2000-01-01", hoje];
  }
}

type VendaPorOrigem = { origem: string | null; pedidos: number; clientes: number; total: number; lucro: number };

// vendas marcadas no pedido ("de onde veio a venda"); antes da migration a coluna não existe e o bloco some
async function vendasPorOrigem(ini: string, fim: string): Promise<VendaPorOrigem[] | null> {
  return consultar<VendaPorOrigem>(
    `select origem_venda as origem, count(*) as pedidos, count(distinct cliente_id) as clientes, coalesce(sum(total_centavos), 0) as total,
            coalesce(sum(lucro_centavos) filter (where status_pagamento = 'pago'), 0) as lucro
       from pedidos where status not in ('novo', 'cancelado') and not a_preco_de_custo and data_agendada between $1 and $2
      group by 1`,
    [ini, fim],
  ).catch(() => null);
}

const COMPARACAO: Record<Periodo, string> = { hoje: "vs ontem", ontem: "vs anteontem", "7d": "vs 7d antes", "30d": "vs 30d antes", tudo: "" };

/** Liga cada lead ao anúncio de onde veio e soma os leads por anúncio. */
function ligarLeads(leads: LeadAoVivo[], linhas: LinhaInsight[]) {
  const chaves = linhas.map((l) => ({ id: l.ad_id, nome: l.ad_name, campanhaId: l.campaign_id, campanha: l.campaign_name }));
  const porAnuncio = new Map<string, LeadsDoAnuncio>();
  const anuncioDoLead = new Map<LeadAoVivo, string | null>();
  for (const l of leads) {
    const id = chaveDoLead(l.utm_content, l.utm_campaign, chaves);
    anuncioDoLead.set(l, id);
    if (!id) continue;
    const c = porAnuncio.get(id) ?? { total: 0, quentes: 0 };
    c.total++;
    if (l.temperatura === "quente") c.quentes++;
    porAnuncio.set(id, c);
  }
  return { porAnuncio, anuncioDoLead };
}

/** Os 4 números do topo, calculados igual para o período atual e para o anterior. */
function numeros(anuncios: Anuncio[], leads: LeadAoVivo[], anuncioDoLead: Map<LeadAoVivo, string | null>) {
  const gasto = anuncios.reduce((s, a) => s + a.gasto, 0);
  const gastoLeads = anuncios.filter((a) => a.segmento === "leads").reduce((s, a) => s + a.gasto, 0);
  const deAnuncio = leads.filter((l) => anuncioDoLead.get(l));
  const quentesDeAnuncio = deAnuncio.filter((l) => l.temperatura === "quente").length;
  return {
    gasto,
    leads: leads.length,
    deAnuncio: deAnuncio.length,
    custoLead: deAnuncio.length && gastoLeads ? gastoLeads / deAnuncio.length : null,
    custoQuente: quentesDeAnuncio && gastoLeads ? gastoLeads / quentesDeAnuncio : null,
  };
}

export default async function Trafego({ searchParams }: PageProps<"/trafego">) {
  await exigirDono();
  const sp = await searchParams;
  const periodo: Periodo = PERIODOS.some((p) => p.valor === sp.periodo) ? (sp.periodo as Periodo) : "hoje";
  const forcarExemplo = sp.exemplo === "1";
  const verAntigas = sp.antigas === "1";
  const ligada = marketingApiAtiva();
  const contas = contasAnuncios();
  const contaSel = contas.find((c) => c.id === sp.conta)?.id ?? "todas";
  const lidas = contaSel === "todas" ? contas.filter((c) => tokenDaConta(c.id)) : contas.filter((c) => c.id === contaSel);
  const hoje = hojeSP();
  const anterior = periodoAnterior(periodo, hoje);
  let exemplo = forcarExemplo || !ligada;
  let erro: string | null = null;
  let falhas: { conta: { id: string; nome: string }; erro: string }[] = [];

  let dados: Pick<Awaited<ReturnType<typeof lerTrafego>>, "linhas" | "info"> = exemplo ? exemploTrafego(periodo) : { linhas: [], info: new Map() };
  let linhasAntes: LinhaInsight[] = [];
  if (!exemplo) {
    const [r, antes] = await Promise.all([lerTrafego(lidas, periodo), lerAnterior(lidas, anterior)]);
    falhas = r.falhas;
    if (r.falhas.length === lidas.length) {
      erro = r.falhas.map((f) => `${f.conta.nome}: ${f.erro}`).join(" · ") || "nenhuma conta com token";
      exemplo = true;
      dados = exemploTrafego(periodo);
    } else {
      dados = r;
      linhasAntes = antes;
    }
  }
  if (exemplo) linhasAntes = anterior ? exemploAnterior(periodo) : [];

  const [ini, fim] = janela(periodo);
  const vendas = await vendasPorOrigem(...datasDasVendas(periodo, hoje));
  const [leads, leadsAntes] = exemplo
    ? [leadsDeExemplo(), anterior ? leadsDeExemplo().slice(2) : []]
    : await Promise.all([
        leadsEntre(ini, fim),
        anterior ? leadsEntre(inicioDoDia(anterior.since), inicioDoDia(somarDias(anterior.until, 1))) : Promise.resolve([]),
      ]);

  // Por padrão só as campanhas ligadas (com algum anúncio rodando ou em análise); as antigas, pausadas, ficam atrás do botão.
  const comGasto = (l: LinhaInsight) => Number(l.spend ?? 0) > 0 || Number(l.impressions ?? 0) > 0;
  const ligadas = new Set(dados.linhas.filter((l) => STATUS_LIGADO.has(dados.info.get(l.ad_id)?.status ?? "")).map((l) => l.campaign_id));
  const filtrar = !verAntigas && ligadas.size > 0;
  const daVez = (l: LinhaInsight) => !filtrar || ligadas.has(l.campaign_id);
  const antigasOcultas = new Set(dados.linhas.filter((l) => comGasto(l) && !ligadas.has(l.campaign_id)).map((l) => l.campaign_id)).size;
  const ativos = dados.linhas.filter((l) => comGasto(l) && daVez(l));
  const { porAnuncio, anuncioDoLead } = ligarLeads(leads, ativos);
  const anuncios = ativos.map((l) => montarAnuncio(l, dados.info.get(l.ad_id), porAnuncio.get(l.ad_id)));
  const segmentos = resumirPorSegmento(anuncios);
  const segAtivo: Segmento =
    (segmentos.find((s) => s.segmento === sp.seg)?.segmento as Segmento | undefined) ?? segmentos[0]?.segmento ?? "leads";
  const atual = segmentos.find((s) => s.segmento === segAtivo);

  const ativosAntes = linhasAntes.filter((l) => comGasto(l) && daVez(l));
  const ligAntes = ligarLeads(leadsAntes, ativosAntes);
  const anunciosAntes = ativosAntes.map((l) => montarAnuncio(l, undefined, ligAntes.porAnuncio.get(l.ad_id)));
  const antesPorId = new Map(anunciosAntes.map((a) => [a.id, a]));

  const n = numeros(anuncios, leads, anuncioDoLead);
  const tem = anterior != null && (anunciosAntes.length > 0 || leadsAntes.length > 0);
  const nAntes = tem ? numeros(anunciosAntes, leadsAntes, ligAntes.anuncioDoLead) : null;
  const alcance = anuncios.reduce((s, a) => s + a.alcance, 0);
  const leadsQuentes = leads.filter((l) => l.temperatura === "quente").length;
  const comparacao = COMPARACAO[periodo];

  const ativosAvaliados = segmentos.flatMap((s) => s.anuncios).filter((a) => a.status === "ACTIVE");
  const decisoes = [...ativosAvaliados].sort((a, b) => ORDEM_DECISAO[a.veredito.tipo] - ORDEM_DECISAO[b.veredito.tipo] || b.gasto - a.gasto);
  const porTipo = (...t: Veredito["tipo"][]) => decisoes.filter((a) => t.includes(a.veredito.tipo));
  // custo por resultado de cada campanha no período anterior, para ver se o custo piorou antes de aumentar verba
  const custoAntesPorCampanha = new Map<string, number | null>();
  const somaAntes = new Map<string, { gasto: number; resultados: number }>();
  for (const a of anunciosAntes) {
    const t = somaAntes.get(a.campanhaId) ?? { gasto: 0, resultados: 0 };
    somaAntes.set(a.campanhaId, { gasto: t.gasto + a.gasto, resultados: t.resultados + a.resultados });
  }
  for (const [id, t] of somaAntes) custoAntesPorCampanha.set(id, t.resultados > 0 ? t.gasto / t.resultados : null);
  const orcamentos = orcamentoPorCampanha(ativosAvaliados, custoAntesPorCampanha);

  const campeao = segmentos
    .flatMap((s) => s.anuncios.slice(0, 1).map((a) => ({ a, s })))
    .filter(({ a }) => a.resultados > 0)
    .sort((x, y) => y.a.nota - x.a.nota || y.a.resultados - x.a.resultados)[0];

  const href = (mudar: Record<string, string>) => {
    const q = new URLSearchParams({
      periodo,
      seg: segAtivo,
      conta: contaSel,
      ...(forcarExemplo ? { exemplo: "1" } : {}),
      ...(verAntigas ? { antigas: "1" } : {}),
      ...mudar,
    });
    return `/trafego?${q}`;
  };
  const contaAtual = contas.find((c) => c.id === contaSel) ?? (contas.length === 1 ? contas[0] : undefined);
  const contaLink = contaAtual?.id ?? contas[0]?.id ?? "";
  const datas = intervaloAtual(periodo, hoje);
  const textoDatas = !datas ? "Todo o período" : datas[0] === datas[1] ? dataLonga(datas[0]) : `${dataCurta(datas[0])} – ${dataCurta(datas[1])}`;

  return (
    <div className="min-h-dvh bg-[radial-gradient(ellipse_at_top_right,#3a1450_0%,#1a0822_45%,#0e0513_100%)] text-white">
      <div className="mx-auto flex w-full max-w-[90rem]">
        {/* menu lateral (computador) */}
        <aside className="sticky top-0 hidden h-dvh w-60 shrink-0 flex-col border-r border-white/5 bg-black/20 px-4 py-6 lg:flex">
          <Link href="/mais" className="mb-8 block px-2">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/atacado/logo-startop.png" alt="StarTop" className="h-11 w-auto" />
            <span className="mt-1 block whitespace-nowrap text-[10px] font-bold tracking-[0.12em] text-amarelo">DISTRIBUIDORA · ATACADO</span>
          </Link>
          <nav className="space-y-1 text-sm">
            {MENU.map((m, i) => (
              <a
                key={m.id}
                href={`#${m.id}`}
                className={`flex items-center gap-3 rounded-xl px-3 py-2.5 ${i === 0 ? "bg-violet-500/20 font-semibold text-white ring-1 ring-violet-400/30" : "text-white/60 hover:bg-white/5 hover:text-white"}`}
              >
                <span className="w-5 text-center">{m.icone}</span>
                {m.nome}
                {i === 0 && <span className="ml-auto h-1.5 w-1.5 rounded-full bg-amarelo" />}
              </a>
            ))}
            <a href={linkGerenciador(contaLink)} target="_blank" rel="noopener" className="flex items-center gap-3 rounded-xl px-3 py-2.5 text-white/60 hover:bg-white/5 hover:text-white">
              <span className="w-5 text-center">∞</span>Gerenciador ↗
            </a>
            <Link href="/mais" className="flex items-center gap-3 rounded-xl px-3 py-2.5 text-white/60 hover:bg-white/5 hover:text-white">
              <span className="w-5 text-center">‹</span>Voltar ao sistema
            </Link>
          </nav>
          {campeao && (
            <div className="mt-auto overflow-hidden rounded-2xl bg-gradient-to-b from-violet-700/60 to-roxo-escuro ring-1 ring-amarelo/30">
              <div className="relative h-40 bg-black/30">
                {campeao.a.miniatura ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={campeao.a.miniatura} alt="" className="h-full w-full object-cover opacity-90" />
                ) : (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src="/atacado/logo-startop.png" alt="" className="mx-auto h-full w-2/3 object-contain opacity-80" />
                )}
                <span className="absolute left-2 top-2 rounded-md bg-amarelo px-1.5 py-0.5 text-[10px] font-black text-roxo-escuro">👑 CAMPEÃO</span>
              </div>
              <div className="p-3">
                <div className="line-clamp-2 text-sm font-extrabold leading-tight">{campeao.a.nome}</div>
                <div className="mt-1 text-xs text-amarelo">{custoTexto(campeao.a.custoPorResultado, campeao.a.resultado)}</div>
                <div className="text-[10px] text-white/50">
                  {compacto(campeao.a.resultados)} {campeao.a.resultado} · {reais(campeao.a.gasto)}
                </div>
              </div>
            </div>
          )}
        </aside>

        <div className="min-w-0 flex-1 px-4 pb-28 pt-4 lg:px-8 lg:pt-6">
          {/* topo */}
          <header id="topo" className="mb-5 scroll-mt-4">
            <div className="mb-4 flex items-center justify-between lg:hidden">
              <Link href="/mais" className="flex items-center gap-2">
                <span className="text-2xl leading-none text-white/60">‹</span>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src="/atacado/logo-startop.png" alt="StarTop" className="h-9 w-auto" />
              </Link>
              <a href={linkGerenciador(contaLink)} target="_blank" rel="noopener" className="rounded-full bg-white/5 px-3 py-1.5 text-xs font-semibold text-white/70 ring-1 ring-white/10">
                ∞ Meta Ads
              </a>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex min-w-0 flex-1 items-center gap-3">
                <h1 className="text-2xl font-extrabold tracking-tight lg:text-3xl">Sala de tráfego</h1>
                <AoVivo atualizadoEm={new Date().toISOString()} />
              </div>
              <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
                <nav className="flex flex-1 gap-1 rounded-2xl bg-white/5 p-1 text-sm ring-1 ring-white/10 sm:flex-none">
                  {PERIODOS.map((p) => (
                    <Link
                      key={p.valor}
                      href={href({ periodo: p.valor })}
                      className={`flex-1 whitespace-nowrap rounded-xl px-3 py-1.5 text-center font-semibold sm:flex-none ${
                        p.valor === periodo ? "bg-amarelo/15 text-amarelo ring-1 ring-amarelo/70" : "text-white/60 hover:text-white"
                      }`}
                    >
                      {p.rotulo}
                    </Link>
                  ))}
                </nav>
                <span className="hidden items-center gap-2 rounded-2xl bg-white/5 px-3 py-2 text-sm text-white/80 ring-1 ring-white/10 sm:flex">
                  📅 {textoDatas}
                </span>
                {(verAntigas || antigasOcultas > 0) && (
                  <Link
                    href={href({ antigas: verAntigas ? "0" : "1" })}
                    className="whitespace-nowrap rounded-2xl bg-white/5 px-3 py-2 text-xs font-semibold text-white/70 ring-1 ring-white/10 hover:text-white"
                  >
                    {verAntigas ? "Só as campanhas ligadas" : `Ver ${antigasOcultas} ${antigasOcultas === 1 ? "campanha antiga" : "campanhas antigas"}`}
                  </Link>
                )}
              </div>
            </div>
          </header>

          {exemplo && (
            <div className="mb-4 rounded-2xl bg-amarelo/10 p-3 text-sm text-amarelo ring-1 ring-amarelo/30">
              {erro ? (
                <>
                  <b>A Meta recusou a leitura:</b> {erro}. Mostrando números de exemplo até o token ser corrigido na Vercel.
                </>
              ) : ligada ? (
                <>
                  <b>Números de exemplo</b> (você abriu com ?exemplo=1).{" "}
                  <Link className="underline" href={`/trafego?periodo=${periodo}`}>
                    Ver os reais
                  </Link>
                </>
              ) : (
                <>
                  <b>Números de exemplo.</b> Para ver os seus, cadastre <code>META_ADS_TOKEN</code> na Vercel (token com permissão ads_read) e faça um novo
                  deploy.
                </>
              )}
            </div>
          )}
          {!exemplo && falhas.length > 0 && (
            <div className="mb-4 rounded-2xl bg-red-500/10 p-3 text-xs text-red-200 ring-1 ring-red-500/30">
              Não consegui ler: {falhas.map((f) => `${f.conta.nome} (${f.erro})`).join(" · ")}. As outras contas aparecem normalmente.
            </div>
          )}

          {/* números */}
          <section id="resumo" className="mb-5 grid scroll-mt-4 grid-cols-2 gap-3 lg:grid-cols-4 lg:gap-0 lg:divide-x lg:divide-white/10 lg:rounded-3xl lg:bg-white/[0.04] lg:p-2 lg:ring-1 lg:ring-white/10">
            <Kpi
              icone="$"
              rotulo="Investido"
              valor={reais(n.gasto)}
              delta={nAntes ? variacao(n.gasto, nAntes.gasto) : null}
              comparacao={comparacao}
              detalhe={`${anuncios.length} anúncios · ${compacto(alcance)} pessoas`}
              neutro
            />
            <Kpi
              icone="👥"
              rotulo="Leads"
              valor={String(n.leads)}
              delta={nAntes ? variacao(n.leads, nAntes.leads) : null}
              comparacao={comparacao}
              detalhe={`${n.deAnuncio} ligados a um anúncio`}
            />
            <Kpi
              icone="🏷️"
              rotulo="Custo por lead"
              valor={n.custoLead != null ? reais(n.custoLead) : "—"}
              delta={nAntes ? variacao(n.custoLead, nAntes.custoLead) : null}
              comparacao={comparacao}
              menorMelhor
              detalhe="verba de leads ÷ leads"
            />
            <Kpi
              icone="🔥"
              ouro
              rotulo="Lead quente"
              valor={n.custoQuente != null ? reais(n.custoQuente) : "—"}
              delta={nAntes ? variacao(n.custoQuente, nAntes.custoQuente) : null}
              comparacao={comparacao}
              menorMelhor
              detalhe={`${leadsQuentes} quentes · o que mais importa`}
            />
          </section>

          {/* vendas reais marcadas no pedido */}
          {vendas && (
            <VendasReais vendas={vendas} gasto={n.gasto} exemplo={exemplo} />
          )}

          {/* decisões */}
          <Bloco id="decisoes" titulo="Decisões para hoje">
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <Decisao tipo="escalar" titulo="Aumentar orçamento" texto="Anúncios bons e baratos: dá para pôr mais verba" itens={porTipo("escalar")} exemplo={exemplo} conta={contaLink} />
              <Decisao tipo="manter" titulo="Manter orçamento" texto="Na média ou aprendendo: não mexa agora" itens={porTipo("manter", "aprendendo")} exemplo={exemplo} conta={contaLink} />
              <Decisao tipo="trocar" titulo="Trocar criativo" texto="Gancho fraco, pouco clique ou público cansado" itens={porTipo("trocar", "atencao")} exemplo={exemplo} conta={contaLink} />
              <Decisao tipo="pausar" titulo="Pausar" texto="Gastando sem trazer resultado" itens={porTipo("pausar")} exemplo={exemplo} conta={contaLink} />
            </div>
            {orcamentos.length > 0 && <OrcamentoCampanhas itens={orcamentos} exemplo={exemplo} conta={contaLink} />}
            <p className="mt-2 text-[11px] text-white/40">
              Toque num bloco para ver quais anúncios e por quê. A verba fica na campanha (não no anúncio): suba no máximo 20% por vez, a cada 2-3 dias. O painel só lê a conta: quem muda é você, no Gerenciador.
            </p>
          </Bloco>

          {/* objetivos */}
          <Bloco id="objetivos" titulo="Objetivos de campanha" direita={<span className="text-xs text-white/40">barra = fatia da verba</span>}>
            {segmentos.length === 0 ? (
              <p className="text-sm text-white/50">Nenhum anúncio gastou neste período.</p>
            ) : (
              <div className="-mx-1 flex snap-x gap-3 overflow-x-auto px-1 pb-1 lg:mx-0 lg:grid lg:grid-cols-[repeat(auto-fit,minmax(11rem,1fr))] lg:overflow-visible lg:px-0">
                {segmentos.map((s) => (
                  <CartaoObjetivo key={s.segmento} s={s} gastoTotal={n.gasto} ativo={s.segmento === segAtivo} href={`${href({ seg: s.segmento })}#criativos`} />
                ))}
              </div>
            )}
          </Bloco>

          {/* criativos */}
          {atual && (
            <Bloco
              id="criativos"
              titulo={`👑 Criativos em destaque · ${SEGMENTOS.find((x) => x.id === atual.segmento)?.rotulo}`}
              direita={<span className="whitespace-nowrap text-xs text-white/50">Ordenar por: Desempenho</span>}
            >
              <div className="-mx-1 flex snap-x gap-3 overflow-x-auto px-1 pb-2">
                {atual.anuncios.map((a, i) => (
                  <CartaoCriativo
                    key={a.id}
                    a={a}
                    posicao={i + 1}
                    custoMedio={atual.custoMedio}
                    exemplo={exemplo}
                    delta={variacao(a.custoPorResultado, antesPorId.get(a.id)?.custoPorResultado ?? null)}
                    comparacao={comparacao}
                  />
                ))}
              </div>
              <p className="mt-1 text-[11px] text-white/40">Média do objetivo: {custoTexto(atual.custoMedio, atual.resultado)}. Do melhor para o pior.</p>
            </Bloco>
          )}

          {/* leads */}
          <Bloco id="leads" titulo="Leads chegando" direita={<span className="text-[10px] font-bold uppercase tracking-wider text-red-400">tempo real</span>}>
            {leads.length === 0 ? (
              <p className="text-sm text-white/50">Nenhum lead neste período.</p>
            ) : (
              <ul className="grid gap-x-6 lg:grid-cols-2">
                {leads.slice(0, 12).map((l, i) => {
                  const id = anuncioDoLead.get(l);
                  const anuncio = id ? anuncios.find((a) => a.id === id) : null;
                  return (
                    <li key={i} className="flex items-center gap-3 border-b border-white/5 py-2.5 text-sm">
                      <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${COR_TEMPERATURA[l.temperatura] ?? "bg-white/40"}`} />
                      <div className="min-w-0 flex-1">
                        <div className="truncate font-semibold">{l.nome}</div>
                        <div className="truncate text-xs text-white/50">{anuncio ? `veio do anúncio “${anuncio.nome}”` : "origem sem anúncio identificado"}</div>
                      </div>
                      <span className="shrink-0 text-xs tabular-nums text-white/40">{haQuanto(l.criado_em)}</span>
                    </li>
                  );
                })}
              </ul>
            )}
            <p className="mt-2 text-[11px] text-white/40">
              Para ligar lead ao anúncio, use nos parâmetros de URL do anúncio:{" "}
              <code className="break-all text-white/70">utm_source=meta&amp;utm_campaign={"{{campaign.id}}"}&amp;utm_content={"{{ad.id}}"}</code>
            </p>
          </Bloco>

          {/* rodapé */}
          <footer className="flex flex-wrap items-center justify-between gap-3 px-1 text-xs text-white/60">
            <span className="flex items-center gap-2">
              <span className="h-2 w-2 rounded-full bg-emerald-400" /> Dados atualizados agora · Meta a cada ~15 min · leads na hora
            </span>
            <div className="flex flex-wrap items-center gap-2">
              {contas.length > 1 ? (
                <div className="flex gap-1 rounded-xl bg-white/5 p-1 ring-1 ring-white/10">
                  {[{ id: "todas", nome: "Todas" }, ...contas].map((c) => (
                    <Link key={c.id} href={href({ conta: c.id })} className={`rounded-lg px-2.5 py-1 font-semibold ${c.id === contaSel ? "bg-white/15 text-white" : "text-white/50"}`}>
                      {c.nome}
                    </Link>
                  ))}
                </div>
              ) : (
                <span className="rounded-xl bg-white/5 px-3 py-1.5 ring-1 ring-white/10">
                  Conta de anúncios: <b className="text-white/90">{contas[0]?.nome ?? "—"}</b>
                </span>
              )}
              <a href={linkGerenciador(contaLink)} target="_blank" rel="noopener" className="rounded-xl bg-white/5 px-3 py-1.5 font-semibold text-white ring-1 ring-white/20">
                <span className="text-sky-400">∞</span> Ver no Meta Ads
              </a>
            </div>
          </footer>
        </div>
      </div>
    </div>
  );
}

/** O que o tráfego vendeu de verdade: pedidos marcados como "cliente novo (tráfego)" no sistema. */
function VendasReais({ vendas, gasto, exemplo }: { vendas: VendaPorOrigem[]; gasto: number; exemplo: boolean }) {
  const de = (o: string | null) => vendas.find((v) => v.origem === o);
  const t = de("trafego");
  const clientes = t?.clientes ?? 0;
  const vendido = (t?.total ?? 0) / 100;
  const lucro = (t?.lucro ?? 0) / 100;
  const sobra = lucro - gasto;
  const custo = !exemplo && clientes ? gasto / clientes : null;
  const retorno = !exemplo && gasto ? vendido / gasto : null;
  const ordem: [string | null, string][] = [
    ["trafego", "Tráfego"],
    ["recorrente", "Recorrente"],
    ["indicacao", "Indicação"],
    ["avulsa", "Avulsa"],
    [null, "Sem marca"],
  ];
  return (
    <Bloco
      id="vendas"
      titulo="💰 Vendas reais do tráfego"
      direita={<span className="text-xs text-white/45">marcadas no pedido</span>}
    >
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <MiniNumero rotulo="Clientes novos do tráfego" valor={String(clientes)} detalhe={`${t?.pedidos ?? 0} pedidos`} />
        <MiniNumero rotulo="Vendido para eles" valor={reais(vendido)} detalhe={`lucro já recebido: ${reais(lucro)}`} />
        <MiniNumero rotulo="Custo por cliente" valor={custo != null ? reais(custo) : "—"} detalhe={exemplo ? "falta o token da Meta" : "verba ÷ clientes novos"} ouro />
        <MiniNumero
          rotulo="Retorno do anúncio"
          valor={retorno != null ? `${retorno.toFixed(1).replace(".", ",")}x` : "—"}
          detalhe={exemplo ? "falta o token da Meta" : "vendido ÷ verba"}
          ouro
        />
      </div>
      {!exemplo && gasto > 0 && (
        <p className={`mt-3 rounded-xl px-3 py-2 text-sm ring-1 ${sobra >= 0 ? "bg-emerald-400/10 text-emerald-200 ring-emerald-400/30" : "bg-orange-400/10 text-orange-200 ring-orange-400/30"}`}>
          Lucro recebido menos a verba: <b>{reais(sobra)}</b>
          {sobra < 0 && " (o anúncio ainda não se pagou neste período)"}
        </p>
      )}
      <div className="mt-3 flex flex-wrap gap-1.5 text-[11px]">
        {ordem
          .map(([o, nome]) => [nome, de(o)] as const)
          .filter(([, v]) => v)
          .map(([nome, v]) => (
            <span key={nome} className="rounded-full bg-white/5 px-2.5 py-1 text-white/70 ring-1 ring-white/10">
              {nome}: <b className="text-white">{v!.pedidos}</b> pedidos · {reais(v!.total / 100)}
            </span>
          ))}
      </div>
      <p className="mt-2 text-[11px] text-white/40">Na hora da venda, marque &quot;Cliente novo (tráfego)&quot; para o pedido contar aqui.</p>
    </Bloco>
  );
}

function MiniNumero({ rotulo, valor, detalhe, ouro }: { rotulo: string; valor: string; detalhe?: string; ouro?: boolean }) {
  return (
    <div className={`rounded-2xl p-3 ring-1 ${ouro ? "bg-amarelo/10 ring-amarelo/40" : "bg-black/20 ring-white/10"}`}>
      <div className="text-[11px] text-white/60">{rotulo}</div>
      <div className={`text-xl font-extrabold tabular-nums ${ouro ? "text-amarelo" : ""}`}>{valor}</div>
      {detalhe && <div className="text-[10px] text-white/40">{detalhe}</div>}
    </div>
  );
}

const MENU = [
  { id: "topo", nome: "Sala de tráfego", icone: "◉" },
  { id: "resumo", nome: "Resumo", icone: "▤" },
  { id: "vendas", nome: "Vendas reais", icone: "💰" },
  { id: "decisoes", nome: "Decisões", icone: "⚡" },
  { id: "objetivos", nome: "Objetivos", icone: "◎" },
  { id: "criativos", nome: "Criativos", icone: "▶" },
  { id: "leads", nome: "Leads", icone: "👥" },
];

/** Status de anúncio que contam como campanha ligada (rodando, em análise ou com aviso). */
const STATUS_LIGADO = new Set(["ACTIVE", "IN_PROCESS", "PENDING_REVIEW", "WITH_ISSUES", "PREAPPROVED", "PENDING_BILLING_INFO"]);

const ORDEM_DECISAO: Record<Veredito["tipo"], number> = { pausar: 0, escalar: 1, trocar: 2, atencao: 3, manter: 4, aprendendo: 5 };

const COR_VEREDITO: Record<Veredito["tipo"], string> = {
  escalar: "bg-amarelo/15 text-amarelo ring-amarelo/50",
  manter: "bg-violet-400/15 text-violet-200 ring-violet-400/30",
  aprendendo: "bg-white/10 text-white/70 ring-white/20",
  trocar: "bg-orange-400/15 text-orange-200 ring-orange-400/40",
  atencao: "bg-orange-400/15 text-orange-200 ring-orange-400/40",
  pausar: "bg-red-500/15 text-red-300 ring-red-500/40",
};
const COR_TEMPERATURA: Record<string, string> = { quente: "bg-red-500", morno: "bg-amarelo", frio: "bg-sky-400" };
const ICONE_SEGMENTO: Record<Segmento, string> = { vendas: "🛒", leads: "📋", trafego: "👆", engajamento: "❤️", reconhecimento: "📣", app: "📱" };

function dataLonga(d: string) {
  return new Intl.DateTimeFormat("pt-BR", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${d}T12:00:00Z`));
}
function dataCurta(d: string) {
  return new Intl.DateTimeFormat("pt-BR", { day: "2-digit", month: "short", timeZone: "UTC" }).format(new Date(`${d}T12:00:00Z`));
}

function Bloco({ id, titulo, direita, children }: { id: string; titulo: string; direita?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section id={id} className="mb-5 scroll-mt-4 rounded-3xl bg-white/[0.04] p-4 ring-1 ring-white/10 backdrop-blur">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="text-sm font-bold sm:text-base">{titulo}</h2>
        {direita}
      </div>
      {children}
    </section>
  );
}

/** Seta verde/vermelha com a variação. Em custo, cair é bom (verde). */
function Delta({ v, comparacao, menorMelhor, neutro }: { v: number | null; comparacao: string; menorMelhor?: boolean; neutro?: boolean }) {
  if (v == null || !comparacao) return <div className="text-[11px] text-white/35">{comparacao ? `sem base ${comparacao}` : "período inteiro"}</div>;
  const subiu = v > 0.0005;
  const caiu = v < -0.0005;
  const bom = menorMelhor ? caiu : subiu;
  const cor = neutro || (!subiu && !caiu) ? "text-white/60" : bom ? "text-emerald-400" : "text-red-400";
  return (
    <div className="text-[11px] tabular-nums">
      <span className={`font-semibold ${cor}`}>
        {subiu ? "↗" : caiu ? "↘" : "→"} {subiu ? "+" : ""}
        {(v * 100).toFixed(1).replace(".", ",")}%
      </span>{" "}
      <span className="text-white/45">{comparacao}</span>
    </div>
  );
}

function Kpi({
  icone,
  rotulo,
  valor,
  detalhe,
  ouro,
  delta,
  comparacao,
  menorMelhor,
  neutro,
}: {
  icone: string;
  rotulo: string;
  valor: string;
  detalhe?: string;
  ouro?: boolean;
  delta: number | null;
  comparacao: string;
  menorMelhor?: boolean;
  neutro?: boolean;
}) {
  return (
    <div className="flex items-start gap-3 rounded-2xl bg-white/[0.04] p-3 ring-1 ring-white/10 lg:bg-transparent lg:px-5 lg:ring-0">
      <span
        className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl text-lg font-black lg:h-14 lg:w-14 lg:text-xl ${
          ouro ? "bg-gradient-to-br from-amarelo to-laranja text-roxo-escuro shadow-lg shadow-amarelo/20" : "bg-gradient-to-br from-violet-500 to-roxo text-white shadow-lg shadow-violet-900/40"
        }`}
      >
        {icone}
      </span>
      <div className="min-w-0">
        <div className="text-xs text-white/60">{rotulo}</div>
        <div className={`text-xl font-extrabold tabular-nums lg:text-[1.7rem] lg:leading-tight ${ouro ? "text-amarelo" : ""}`}>{valor}</div>
        <Delta v={delta} comparacao={comparacao} menorMelhor={menorMelhor} neutro={neutro} />
        {detalhe && <div className="mt-0.5 hidden text-[10px] leading-tight text-white/35 sm:block">{detalhe}</div>}
      </div>
    </div>
  );
}

type Avaliado = Anuncio & { veredito: Veredito; nota: number };

function Decisao({ tipo, titulo, texto, itens, exemplo, conta }: { tipo: Veredito["tipo"]; titulo: string; texto: string; itens: Avaliado[]; exemplo: boolean; conta: string }) {
  const estilo = {
    escalar: { caixa: "bg-gradient-to-br from-amarelo/25 to-amarelo/5 ring-amarelo/70 shadow-lg shadow-amarelo/10", icone: "bg-amarelo/90 text-roxo-escuro", simbolo: "🚀" },
    pausar: { caixa: "bg-gradient-to-br from-violet-500/20 to-white/[0.03] ring-violet-400/40", icone: "bg-violet-500/40 text-white", simbolo: "⏸" },
    manter: { caixa: "bg-gradient-to-br from-violet-500/20 to-white/[0.03] ring-violet-400/40", icone: "bg-violet-500/40 text-white", simbolo: "⚖️" },
    trocar: { caixa: "bg-gradient-to-br from-orange-400/20 to-white/[0.03] ring-orange-400/40", icone: "bg-orange-400/40 text-white", simbolo: "🔄" },
  }[tipo as "escalar" | "pausar" | "manter" | "trocar"];
  return (
    <details className={`group min-w-0 rounded-2xl p-3 ring-1 ${estilo.caixa}`}>
      <summary className="flex cursor-pointer list-none items-center gap-3">
        <span className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-xl text-xl ${estilo.icone}`}>{estilo.simbolo}</span>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 text-base font-bold">
            {titulo}
            <span className={`rounded-full px-2 text-xs tabular-nums ${itens.length ? "bg-white/20" : "bg-white/10 text-white/50"}`}>{itens.length}</span>
          </div>
          <div className="text-xs leading-snug text-white/65">{texto}</div>
        </div>
        <span className="text-xl text-white/50 transition group-open:rotate-90">›</span>
      </summary>
      {itens.length === 0 ? (
        <p className="mt-3 rounded-xl bg-black/20 p-2.5 text-xs text-white/50">Nenhum anúncio aqui agora.</p>
      ) : (
        <ul className="mt-3 space-y-2">
          {itens.map((a) => (
            <li key={a.id} className="rounded-xl bg-black/25 p-2.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <b className="truncate text-sm">{a.nome}</b>
                <a href={exemplo ? linkGerenciador(conta) : linkGerenciador(a.conta, a.id)} target="_blank" rel="noopener" className="shrink-0 font-semibold text-amarelo">
                  Abrir ↗
                </a>
              </div>
              <p className="mt-0.5 text-white/60">{a.veredito.porque}</p>
            </li>
          ))}
        </ul>
      )}
    </details>
  );
}

const COR_ORCAMENTO: Record<DecisaoOrcamento["tipo"], string> = {
  aumentar: "bg-amarelo/15 text-amarelo ring-amarelo/50",
  manter: "bg-violet-400/15 text-violet-200 ring-violet-400/30",
  aprendendo: "bg-white/10 text-white/70 ring-white/20",
  reduzir: "bg-red-500/15 text-red-300 ring-red-500/40",
};

/** Orçamento de cada campanha: aumentar, manter ou segurar, com o motivo. */
function OrcamentoCampanhas({ itens, exemplo, conta }: { itens: DecisaoOrcamento[]; exemplo: boolean; conta: string }) {
  return (
    <div className="mt-3 rounded-2xl bg-black/20 p-3 ring-1 ring-white/10">
      <div className="mb-2 text-sm font-bold">💸 Orçamento por campanha</div>
      <ul className="space-y-2">
        {itens.map((c) => (
          <li key={c.campanhaId} className="rounded-xl bg-white/[0.04] p-2.5 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <b className="min-w-0 flex-1 truncate text-sm">{c.campanha}</b>
              <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ring-1 ${COR_ORCAMENTO[c.tipo]}`}>{c.titulo}</span>
              <a
                href={exemplo ? linkGerenciador(conta) : `https://adsmanager.facebook.com/adsmanager/manage/campaigns?act=${c.conta}&selected_campaign_ids=${c.campanhaId}`}
                target="_blank"
                rel="noopener"
                className="shrink-0 font-semibold text-amarelo"
              >
                Abrir ↗
              </a>
            </div>
            <div className="mt-1 text-white/45 tabular-nums">
              {reais(c.gasto)} · {compacto(c.resultados)} {c.resultado} · {custoTexto(c.custo, c.resultado)}
            </div>
            <p className="mt-0.5 text-white/65">{c.porque}</p>
          </li>
        ))}
      </ul>
    </div>
  );
}

function CartaoObjetivo({ s, gastoTotal, ativo, href }: { s: ResumoSegmento; gastoTotal: number; ativo: boolean; href: string }) {
  const info = SEGMENTOS.find((x) => x.id === s.segmento)!;
  const fatia = gastoTotal ? s.gasto / gastoTotal : 0;
  const principal = s.segmento === "vendas" ? reais(s.gasto) : compacto(s.resultados);
  return (
    <Link
      href={href}
      className={`block w-40 shrink-0 snap-start rounded-2xl p-3 ring-1 transition lg:w-auto lg:p-4 ${ativo ? "bg-amarelo/10 ring-amarelo/70" : "bg-black/20 ring-white/10 hover:ring-white/30"}`}
    >
      <div className="flex items-center gap-2 text-sm font-semibold text-white/80">
        <span>{ICONE_SEGMENTO[s.segmento]}</span> {info.rotulo}
      </div>
      <div className="mt-2 text-xl font-extrabold tabular-nums lg:text-2xl">{principal}</div>
      <div className="truncate text-[11px] text-white/50">
        {s.segmento === "vendas" ? `${compacto(s.resultados)} ${s.resultado}` : s.resultado} · {custoTexto(s.custoMedio, s.resultado)}
      </div>
      <div className="mt-3 flex items-center gap-2">
        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-white/10">
          <div className={`h-full rounded-full ${ativo ? "bg-amarelo" : "bg-violet-400"}`} style={{ width: `${Math.max(3, fatia * 100)}%` }} />
        </div>
        <span className="text-[11px] font-semibold tabular-nums text-white/70">{pct(fatia)}</span>
      </div>
      <div className="mt-0.5 text-[10px] text-white/40">{reais(s.gasto)} da verba</div>
    </Link>
  );
}

function CartaoCriativo({
  a,
  posicao,
  custoMedio,
  exemplo,
  delta,
  comparacao,
}: {
  a: Avaliado;
  posicao: number;
  custoMedio: number | null;
  exemplo: boolean;
  delta: number | null;
  comparacao: string;
}) {
  const relativo = custoMedio && a.custoPorResultado ? a.custoPorResultado / custoMedio : null;
  const [valor, por] = custoTexto(a.custoPorResultado, a.resultado).split(" por ");
  const campeao = posicao === 1 && a.resultados > 0;
  return (
    <article className={`flex w-[19rem] shrink-0 snap-start flex-col rounded-2xl bg-black/25 p-3 ring-1 ${campeao ? "ring-amarelo/70" : "ring-white/10"}`}>
      <div className="flex gap-3">
        <div className="relative h-40 w-24 shrink-0 overflow-hidden rounded-xl bg-gradient-to-br from-violet-700 to-roxo-escuro ring-1 ring-white/10">
          {a.miniatura ? (
            // miniatura vem do CDN da Meta (URL assinada que expira); img simples evita configurar domínios no next/image
            // eslint-disable-next-line @next/next/no-img-element
            <img src={a.miniatura} alt="" className="h-full w-full object-cover" />
          ) : null}
          <span className="absolute inset-0 flex items-center justify-center">
            <span className="flex h-9 w-9 items-center justify-center rounded-full bg-black/50 text-sm text-white ring-1 ring-white/40">{a.video ? "▶" : "▦"}</span>
          </span>
          <span
            className={`absolute left-1.5 top-1.5 flex h-6 min-w-6 items-center justify-center rounded-md px-1 text-xs font-black ${
              campeao ? "bg-amarelo text-roxo-escuro" : "bg-white/80 text-roxo-escuro"
            }`}
          >
            {posicao}
          </span>
        </div>
        <div className="flex min-w-0 flex-1 flex-col">
          <h3 className="line-clamp-2 text-sm font-bold leading-tight">{a.nome}</h3>
          <span className={`mt-1 self-start rounded-full px-2 py-0.5 text-[10px] font-bold ring-1 ${COR_VEREDITO[a.veredito.tipo]}`}>{a.veredito.titulo}</span>
          <div className="mt-2 flex items-baseline justify-between text-[10px] uppercase tracking-wide text-white/40">
            Retenção
            {a.video && <span className="text-xs font-bold normal-case text-amarelo">{pct(a.video.retencao[3])}</span>}
          </div>
          <Curva v={a.video ? [1, a.video.gancho, ...a.video.retencao] : null} />
          {a.video && <div className="text-[10px] text-white/50">gancho 3s {pct(a.video.gancho)}</div>}
          <dl className="mt-auto grid grid-cols-2 gap-1 pt-2">
            <div>
              <dt className="text-[10px] text-white/45">Investido</dt>
              <dd className="text-sm font-bold tabular-nums">{reais(a.gasto)}</dd>
            </div>
            <div>
              <dt className="truncate text-[10px] text-white/45">{a.resultado}</dt>
              <dd className="text-sm font-bold tabular-nums">
                {compacto(a.resultados)}{" "}
                <span className={`text-[11px] font-semibold ${relativo == null ? "text-white/60" : relativo <= 0.8 ? "text-emerald-400" : relativo >= 1.5 ? "text-red-400" : "text-white/60"}`}>
                  {valor}
                </span>
              </dd>
            </div>
          </dl>
        </div>
      </div>
      <div className="mt-2 flex items-center justify-between gap-2 rounded-lg bg-white/5 px-2 py-1.5">
        <Delta v={delta} comparacao={comparacao ? `no custo por ${por ?? "resultado"} ${comparacao}` : ""} menorMelhor />
      </div>
      <div className="mt-1.5 flex justify-between px-1 text-[11px] text-white/55">
        <span className={a.impressoes > 500 && a.ctrLink < 0.01 && a.segmento !== "reconhecimento" ? "text-red-300" : ""}>CTR {pct(a.ctrLink, 2)}</span>
        <span className={a.frequencia > 3 ? "text-red-300" : ""}>freq. {a.frequencia.toFixed(1)}</span>
        <span>quentes {a.leads.total ? `${a.leads.quentes}/${a.leads.total}` : "—"}</span>
      </div>
      <p className="mt-2 flex-1 text-[11px] leading-snug text-white/60">{a.veredito.porque}</p>
      {!exemplo && (
        <a href={linkGerenciador(a.conta, a.id)} target="_blank" rel="noopener" className="mt-2 text-xs font-semibold text-amarelo">
          Abrir no Gerenciador ↗
        </a>
      )}
    </article>
  );
}

/** Curva de retenção do vídeo: 100% → 3 s → 25% → 50% → 75% → fim. */
function Curva({ v }: { v: number[] | null }) {
  if (!v) return <div className="mt-1 flex h-10 items-center text-[10px] text-white/30">imagem, sem vídeo</div>;
  const w = 150;
  const h = 40;
  const pts = v.map((y, i) => `${(i / (v.length - 1)) * w},${h - Math.max(0, Math.min(1, y)) * (h - 2) - 1}`);
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="mt-1 h-10 w-full" preserveAspectRatio="none" aria-hidden>
      <defs>
        <linearGradient id="curva" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#f2b705" stopOpacity="0.45" />
          <stop offset="1" stopColor="#f2b705" stopOpacity="0" />
        </linearGradient>
      </defs>
      <polygon points={`0,${h} ${pts.join(" ")} ${w},${h}`} fill="url(#curva)" />
      <polyline points={pts.join(" ")} fill="none" stroke="#f2b705" strokeWidth="2" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

function haQuanto(iso: string) {
  const min = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (min < 1) return "agora";
  if (min < 60) return `${min} min`;
  if (min < 60 * 24) return `${Math.floor(min / 60)} h`;
  return `${Math.floor(min / 1440)} d`;
}
