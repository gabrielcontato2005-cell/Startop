import Link from "next/link";
import { consultar } from "@/lib/db";
import { PERIODOS, contasAnuncios, lerTrafego, linkGerenciador, marketingApiAtiva, tokenDaConta, type Periodo } from "@/lib/meta-ads";
import { hojeSP, somarDias } from "@/lib/regras/horario";
import {
  SEGMENTOS,
  chaveDoLead,
  compacto,
  custoTexto,
  montarAnuncio,
  pct,
  reais,
  resumirPorSegmento,
  type Anuncio,
  type LeadsDoAnuncio,
  type ResumoSegmento,
  type Segmento,
  type Veredito,
} from "@/lib/regras/trafego";
import { exemploTrafego, leadsDeExemplo } from "@/lib/regras/trafego-exemplo";
import { exigirDono } from "@/lib/sessao";
import AoVivo from "./ao-vivo";

export const metadata = { title: "Tráfego ao vivo" };

type LeadAoVivo = {
  origem: "atacado";
  nome: string;
  temperatura: string;
  utm_content: string | null;
  utm_campaign: string | null;
  criado_em: string;
};

function janela(periodo: Periodo): [string, string] {
  const hoje = hojeSP();
  const inicioDoDia = (d: string) => new Date(`${d}T00:00:00-03:00`).toISOString();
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

async function leadsDoPeriodo(periodo: Periodo): Promise<LeadAoVivo[]> {
  const [ini, fim] = janela(periodo);
  const sql = (tabela: string, origem: string) =>
    `select '${origem}' as origem, nome, temperatura, utm_content, utm_campaign, criado_em
       from ${tabela} where criado_em >= $1 and criado_em < $2 order by criado_em desc limit 500`;
  // cada tabela por conta: se uma migration ainda não rodou, o painel abre com a outra
  // só os leads do atacado StarTop (o painel é da venda de açaí; a Ápice fica de fora)
  return consultar<LeadAoVivo>(sql("leads_atacado", "atacado"), [ini, fim]).catch(() => []);
}

export default async function Trafego({ searchParams }: PageProps<"/trafego">) {
  await exigirDono();
  const sp = await searchParams;
  const periodo: Periodo = PERIODOS.some((p) => p.valor === sp.periodo) ? (sp.periodo as Periodo) : "hoje";
  const forcarExemplo = sp.exemplo === "1";
  const ligada = marketingApiAtiva();
  const contas = contasAnuncios();
  const contaSel = contas.find((c) => c.id === sp.conta)?.id ?? "todas";
  const lidas = contaSel === "todas" ? contas.filter((c) => tokenDaConta(c.id)) : contas.filter((c) => c.id === contaSel);
  let exemplo = forcarExemplo || !ligada;
  let erro: string | null = null;
  let falhas: { conta: { id: string; nome: string }; erro: string }[] = [];

  let dados: Pick<Awaited<ReturnType<typeof lerTrafego>>, "linhas" | "info"> = exemplo ? exemploTrafego(periodo) : { linhas: [], info: new Map() };
  if (!exemplo) {
    const r = await lerTrafego(lidas, periodo);
    falhas = r.falhas;
    if (r.falhas.length === lidas.length) {
      erro = r.falhas.map((f) => `${f.conta.nome}: ${f.erro}`).join(" · ") || "nenhuma conta com token";
      exemplo = true;
      dados = exemploTrafego(periodo);
    } else {
      dados = r;
    }
  }

  const leads: LeadAoVivo[] = exemplo
    ? leadsDeExemplo()
    : await leadsDoPeriodo(periodo);

  const ativos = dados.linhas.filter((l) => Number(l.spend ?? 0) > 0 || Number(l.impressions ?? 0) > 0);
  const chaves = ativos.map((l) => ({ id: l.ad_id, nome: l.ad_name, campanhaId: l.campaign_id, campanha: l.campaign_name }));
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
  const anuncios = ativos.map((l) => montarAnuncio(l, dados.info.get(l.ad_id), porAnuncio.get(l.ad_id)));
  const segmentos = resumirPorSegmento(anuncios);
  const segAtivo: Segmento =
    (segmentos.find((s) => s.segmento === sp.seg)?.segmento as Segmento | undefined) ?? segmentos[0]?.segmento ?? "leads";
  const atual = segmentos.find((s) => s.segmento === segAtivo);

  const gasto = anuncios.reduce((s, a) => s + a.gasto, 0);
  const alcance = anuncios.reduce((s, a) => s + a.alcance, 0);
  const leadsQuentes = leads.filter((l) => l.temperatura === "quente").length;
  const leadsDeAnuncio = [...anuncioDoLead.values()].filter(Boolean).length;
  const gastoLeads = segmentos.filter((s) => s.segmento === "leads").reduce((s, x) => s + x.gasto, 0);
  const quentesDeAnuncio = segmentos.reduce((s, x) => s + x.leads.quentes, 0);

  const decisoes = segmentos
    .flatMap((s) => s.anuncios)
    .filter((a) => a.status === "ACTIVE" && (a.veredito.tipo === "escalar" || a.veredito.tipo === "pausar" || a.veredito.tipo === "atencao"))
    .sort((a, b) => ORDEM_DECISAO[a.veredito.tipo] - ORDEM_DECISAO[b.veredito.tipo] || b.gasto - a.gasto);

  const href = (mudar: Record<string, string>) => {
    const q = new URLSearchParams({ periodo, seg: segAtivo, conta: contaSel, ...(forcarExemplo ? { exemplo: "1" } : {}), ...mudar });
    return `/trafego?${q}`;
  };

  const contaAtual = contas.find((c) => c.id === contaSel);
  const porTipo = (t: Veredito["tipo"]) => decisoes.filter((a) => a.veredito.tipo === t);

  return (
    <div className="min-h-dvh bg-[radial-gradient(ellipse_at_top,#3a1450_0%,#1a0822_45%,#0e0513_100%)] text-white">
      <div className="mx-auto w-full max-w-6xl px-4 pb-28 pt-4 lg:px-6">
        {/* topo */}
        <header className="mb-5 flex flex-wrap items-center gap-3">
          <Link href="/mais" className="-ml-1 rounded-full p-1 text-2xl leading-none text-white/60" aria-label="Voltar">
            ‹
          </Link>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/atacado/logo-startop.png" alt="StarTop" className="h-9 w-auto" />
          <div className="flex flex-1 items-center gap-2">
            <h1 className="text-xl font-extrabold tracking-tight sm:text-2xl">Sala de tráfego</h1>
            <AoVivo atualizadoEm={new Date().toISOString()} />
          </div>
          <nav className="flex w-full gap-1 rounded-2xl bg-white/5 p-1 text-sm ring-1 ring-white/10 sm:w-auto">
            {PERIODOS.map((p) => (
              <Link
                key={p.valor}
                href={href({ periodo: p.valor })}
                className={`flex-1 whitespace-nowrap rounded-xl px-3 py-1.5 text-center font-semibold sm:flex-none ${
                  p.valor === periodo ? "bg-amarelo/15 text-amarelo ring-1 ring-amarelo/70" : "text-white/60"
                }`}
              >
                {p.rotulo}
              </Link>
            ))}
          </nav>
        </header>

        {exemplo && (
          <div className="mb-4 rounded-2xl bg-amarelo/10 p-3 text-sm text-amarelo ring-1 ring-amarelo/30">
            {erro ? (
              <>
                <b>A Meta recusou a leitura:</b> {erro}. Mostrando números de exemplo até o token ser corrigido na Vercel.
              </>
            ) : ligada ? (
              <>
                <b>Números de exemplo</b> (você abriu com ?exemplo=1). <Link className="underline" href={`/trafego?periodo=${periodo}`}>Ver os reais</Link>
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
        <section className="mb-5 grid grid-cols-2 gap-3 rounded-3xl bg-white/[0.04] p-3 ring-1 ring-white/10 lg:grid-cols-4 lg:p-4">
          <Kpi icone="$" rotulo="Investido" valor={reais(gasto)} detalhe={`${anuncios.length} anúncios no ar · ${compacto(alcance)} pessoas`} />
          <Kpi icone="👥" rotulo="Leads" valor={String(leads.length)} detalhe={`${leadsDeAnuncio} ligados a um anúncio`} />
          <Kpi
            icone="🏷️"
            rotulo="Custo por lead"
            valor={leadsDeAnuncio && gastoLeads ? reais(gastoLeads / leadsDeAnuncio) : "—"}
            detalhe="verba de leads ÷ leads do formulário"
          />
          <Kpi
            icone="🔥"
            ouro
            rotulo="Lead quente"
            valor={quentesDeAnuncio && gastoLeads ? reais(gastoLeads / quentesDeAnuncio) : "—"}
            detalhe={`${leadsQuentes} quentes · o número que mais importa`}
          />
        </section>

        {/* decisões */}
        <Bloco titulo="Decisões para hoje">
          <div className="grid gap-3 md:grid-cols-3">
            <Decisao tipo="escalar" titulo="Escalar" vazio="Nenhum anúncio pronto para mais verba" itens={porTipo("escalar")} exemplo={exemplo} conta={contas[0]?.id ?? ""} />
            <Decisao tipo="pausar" titulo="Pausar" vazio="Nenhum anúncio queimando verba" itens={porTipo("pausar")} exemplo={exemplo} conta={contas[0]?.id ?? ""} />
            <Decisao tipo="atencao" titulo="Ajustar" vazio="Nenhum ajuste pendente" itens={porTipo("atencao")} exemplo={exemplo} conta={contas[0]?.id ?? ""} />
          </div>
          <p className="mt-2 text-[11px] text-white/40">O painel só lê a conta. Pausar ou aumentar verba é você quem faz no Gerenciador.</p>
        </Bloco>

        {/* objetivos */}
        <Bloco titulo="Objetivos de campanha" direita={<span className="text-xs text-white/40">toque para ver os criativos</span>}>
          {segmentos.length === 0 ? (
            <p className="text-sm text-white/50">Nenhum anúncio gastou neste período.</p>
          ) : (
            <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-6">
              {segmentos.map((s) => (
                <CartaoObjetivo key={s.segmento} s={s} gastoTotal={gasto} ativo={s.segmento === segAtivo} href={href({ seg: s.segmento })} />
              ))}
            </div>
          )}
        </Bloco>

        {/* criativos */}
        {atual && (
          <Bloco
            titulo={`👑 Criativos em destaque · ${SEGMENTOS.find((x) => x.id === atual.segmento)?.rotulo}`}
            direita={<span className="text-xs text-white/50">média: {custoTexto(atual.custoMedio, atual.resultado)}</span>}
          >
            <div className="-mx-1 flex snap-x gap-3 overflow-x-auto px-1 pb-2">
              {atual.anuncios.map((a, i) => (
                <CartaoCriativo key={a.id} a={a} posicao={i + 1} custoMedio={atual.custoMedio} exemplo={exemplo} />
              ))}
            </div>
          </Bloco>
        )}

        {/* leads */}
        <Bloco titulo="Leads chegando" direita={<span className="text-[10px] font-bold uppercase tracking-wider text-red-400">tempo real</span>}>
          {leads.length === 0 ? (
            <p className="text-sm text-white/50">Nenhum lead neste período.</p>
          ) : (
            <ul className="divide-y divide-white/5">
              {leads.slice(0, 12).map((l, i) => {
                const id = anuncioDoLead.get(l);
                const anuncio = id ? anuncios.find((a) => a.id === id) : null;
                return (
                  <li key={i} className="flex items-center gap-3 py-2.5 text-sm">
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
            <code className="text-white/70">utm_source=meta&amp;utm_campaign={"{{campaign.id}}"}&amp;utm_content={"{{ad.id}}"}</code>
          </p>
        </Bloco>

        {/* rodapé */}
        <footer className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-white/[0.04] px-4 py-3 text-xs text-white/60 ring-1 ring-white/10">
          <span className="flex items-center gap-2">
            <span className="h-2 w-2 rounded-full bg-emerald-400" /> Meta atualiza a cada ~15 min · leads na hora · página a cada 1 min
          </span>
          <div className="flex flex-wrap items-center gap-2">
            {contas.length > 1 && (
              <div className="flex gap-1 rounded-xl bg-black/20 p-1">
                {[{ id: "todas", nome: "Todas" }, ...contas].map((c) => (
                  <Link
                    key={c.id}
                    href={href({ conta: c.id })}
                    className={`rounded-lg px-2.5 py-1 font-semibold ${c.id === contaSel ? "bg-white/15 text-white" : "text-white/50"}`}
                  >
                    {c.nome}
                  </Link>
                ))}
              </div>
            )}
            <a
              href={linkGerenciador(contaAtual?.id ?? contas[0]?.id ?? "")}
              target="_blank"
              rel="noopener"
              className="rounded-xl px-3 py-1.5 font-semibold text-white ring-1 ring-white/20"
            >
              Ver no Meta Ads ↗
            </a>
          </div>
        </footer>
      </div>
    </div>
  );
}

const ORDEM_DECISAO: Record<Veredito["tipo"], number> = { pausar: 0, escalar: 1, atencao: 2, manter: 3, aprendendo: 4 };

const COR_VEREDITO: Record<Veredito["tipo"], string> = {
  escalar: "bg-amarelo/15 text-amarelo ring-amarelo/50",
  manter: "bg-violet-400/15 text-violet-200 ring-violet-400/30",
  aprendendo: "bg-white/10 text-white/70 ring-white/20",
  atencao: "bg-orange-400/15 text-orange-200 ring-orange-400/40",
  pausar: "bg-red-500/15 text-red-300 ring-red-500/40",
};
const COR_TEMPERATURA: Record<string, string> = { quente: "bg-red-500", morno: "bg-amarelo", frio: "bg-sky-400" };
const ICONE_SEGMENTO: Record<Segmento, string> = { vendas: "🛒", leads: "📋", trafego: "👆", engajamento: "❤️", reconhecimento: "📣", app: "📱" };

function Bloco({ titulo, direita, children }: { titulo: string; direita?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="mb-5 rounded-3xl bg-white/[0.04] p-4 ring-1 ring-white/10 backdrop-blur">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="text-sm font-bold sm:text-base">{titulo}</h2>
        {direita}
      </div>
      {children}
    </section>
  );
}

function Kpi({ icone, rotulo, valor, detalhe, ouro }: { icone: string; rotulo: string; valor: string; detalhe?: string; ouro?: boolean }) {
  return (
    <div className="flex items-start gap-3 rounded-2xl p-2">
      <span
        className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl text-lg font-black ${
          ouro ? "bg-gradient-to-br from-amarelo to-laranja text-roxo-escuro shadow-lg shadow-amarelo/20" : "bg-gradient-to-br from-violet-500 to-roxo text-white shadow-lg shadow-violet-900/40"
        }`}
      >
        {icone}
      </span>
      <div className="min-w-0">
        <div className="text-xs text-white/60">{rotulo}</div>
        <div className={`text-xl font-extrabold tabular-nums sm:text-2xl ${ouro ? "text-amarelo" : ""}`}>{valor}</div>
        {detalhe && <div className="text-[11px] leading-tight text-white/45">{detalhe}</div>}
      </div>
    </div>
  );
}

type Avaliado = Anuncio & { veredito: Veredito; nota: number };

function Decisao({ tipo, titulo, vazio, itens, exemplo, conta }: { tipo: Veredito["tipo"]; titulo: string; vazio: string; itens: Avaliado[]; exemplo: boolean; conta: string }) {
  const estilo = {
    escalar: { caixa: "bg-gradient-to-br from-amarelo/25 to-amarelo/5 ring-amarelo/60", icone: "bg-amarelo text-roxo-escuro", simbolo: "🚀" },
    pausar: { caixa: "bg-white/[0.04] ring-violet-400/30", icone: "bg-violet-500/30 text-white", simbolo: "⏸" },
    atencao: { caixa: "bg-white/[0.04] ring-violet-400/30", icone: "bg-violet-500/30 text-white", simbolo: "🎚️" },
  }[tipo as "escalar" | "pausar" | "atencao"];
  return (
    <details className={`group min-w-0 rounded-2xl p-3 ring-1 ${estilo.caixa}`} open={itens.length > 0 && tipo !== "atencao"}>
      <summary className="flex cursor-pointer list-none items-center gap-3">
        <span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-lg ${estilo.icone}`}>{estilo.simbolo}</span>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 font-bold">
            {titulo}
            <span className="rounded-full bg-white/15 px-2 text-xs tabular-nums">{itens.length}</span>
          </div>
          <div className="truncate text-xs text-white/60">{itens.length ? itens.map((a) => a.nome).join(" · ") : vazio}</div>
        </div>
        <span className="text-white/40 transition group-open:rotate-90">›</span>
      </summary>
      {itens.length > 0 && (
        <ul className="mt-3 space-y-2">
          {itens.map((a) => (
            <li key={a.id} className="rounded-xl bg-black/20 p-2.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <b className="truncate text-sm">{a.nome}</b>
                <a
                  href={exemplo ? linkGerenciador(conta) : linkGerenciador(a.conta, a.id)}
                  target="_blank"
                  rel="noopener"
                  className="shrink-0 font-semibold text-amarelo"
                >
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

function CartaoObjetivo({ s, gastoTotal, ativo, href }: { s: ResumoSegmento; gastoTotal: number; ativo: boolean; href: string }) {
  const info = SEGMENTOS.find((x) => x.id === s.segmento)!;
  const fatia = gastoTotal ? s.gasto / gastoTotal : 0;
  return (
    <Link href={href} className={`block rounded-2xl p-3 ring-1 transition ${ativo ? "bg-amarelo/10 ring-amarelo/70" : "bg-black/20 ring-white/10 hover:ring-white/30"}`}>
      <div className="flex items-center gap-2 text-sm font-semibold text-white/80">
        <span>{ICONE_SEGMENTO[s.segmento]}</span> {info.rotulo}
      </div>
      <div className="mt-2 text-xl font-extrabold tabular-nums">{compacto(s.resultados)}</div>
      <div className="text-[11px] text-white/50">
        {s.resultado} · {custoTexto(s.custoMedio, s.resultado)}
      </div>
      <div className="mt-2 flex items-center gap-2">
        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-white/10">
          <div className={`h-full rounded-full ${ativo ? "bg-amarelo" : "bg-violet-400"}`} style={{ width: `${Math.max(3, fatia * 100)}%` }} />
        </div>
        <span className="text-[11px] tabular-nums text-white/60">{pct(fatia)}</span>
      </div>
      <div className="mt-0.5 text-[10px] text-white/40">{reais(s.gasto)} da verba</div>
    </Link>
  );
}

function CartaoCriativo({ a, posicao, custoMedio, exemplo }: { a: Avaliado; posicao: number; custoMedio: number | null; exemplo: boolean }) {
  const relativo = custoMedio && a.custoPorResultado ? a.custoPorResultado / custoMedio : null;
  const [valor, por] = custoTexto(a.custoPorResultado, a.resultado).split(" por ");
  const campeao = posicao === 1 && a.resultados > 0;
  return (
    <article className={`flex w-[17.5rem] shrink-0 snap-start flex-col rounded-2xl bg-black/25 p-3 ring-1 ${campeao ? "ring-amarelo/70" : "ring-white/10"}`}>
      <div className="flex gap-3">
        <div className="relative h-36 w-24 shrink-0 overflow-hidden rounded-xl bg-gradient-to-br from-violet-700 to-roxo-escuro ring-1 ring-white/10">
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
        <div className="min-w-0 flex-1">
          <h3 className="line-clamp-2 text-sm font-bold leading-tight">{a.nome}</h3>
          <span className={`mt-1 inline-block rounded-full px-2 py-0.5 text-[10px] font-bold ring-1 ${COR_VEREDITO[a.veredito.tipo]}`}>{a.veredito.titulo}</span>
          <div className="mt-2 text-[10px] uppercase tracking-wide text-white/40">Retenção</div>
          <Curva v={a.video ? [1, a.video.gancho, ...a.video.retencao] : null} />
          {a.video && <div className="text-[10px] text-white/50">gancho {pct(a.video.gancho)} · fim {pct(a.video.retencao[3])}</div>}
        </div>
      </div>
      <dl className="mt-3 grid grid-cols-3 gap-1 text-center">
        <div>
          <dt className="text-[10px] text-white/45">Investido</dt>
          <dd className="text-sm font-bold tabular-nums">{reais(a.gasto)}</dd>
        </div>
        <div>
          <dt className="text-[10px] text-white/45">{a.resultado}</dt>
          <dd className="text-sm font-bold tabular-nums">{compacto(a.resultados)}</dd>
        </div>
        <div>
          <dt className="text-[10px] text-white/45">por {por ?? "resultado"}</dt>
          <dd className={`text-sm font-bold tabular-nums ${relativo == null ? "" : relativo <= 0.8 ? "text-emerald-400" : relativo >= 1.5 ? "text-red-400" : ""}`}>{valor}</dd>
        </div>
      </dl>
      <div className="mt-2 flex justify-between rounded-lg bg-white/5 px-2 py-1 text-[11px] text-white/60">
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
