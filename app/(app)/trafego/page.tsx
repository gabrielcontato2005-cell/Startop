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
  origem: "apice" | "atacado";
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
  const [apice, atacado] = await Promise.all([
    consultar<LeadAoVivo>(sql("leads", "apice"), [ini, fim]).catch(() => []),
    consultar<LeadAoVivo>(sql("leads_atacado", "atacado"), [ini, fim]).catch(() => []),
  ]);
  return [...apice, ...atacado].sort((a, b) => b.criado_em.localeCompare(a.criado_em));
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

  return (
    <div className="min-h-dvh bg-[#0b090d] text-zinc-100">
      <div className="mx-auto w-full max-w-5xl px-4 pb-28 pt-4">
        <header className="mb-4 flex flex-wrap items-center gap-3">
          <Link href="/mais" className="-ml-2 rounded-full p-2 text-2xl leading-none text-zinc-400" aria-label="Voltar">
            ‹
          </Link>
          <div className="flex-1">
            <h1 className="text-xl font-extrabold tracking-tight">
              Sala de <span className="text-red-500">tráfego</span>
            </h1>
            <p className="text-xs text-zinc-500">
              {contaSel === "todas" ? `${contas.length} contas de anúncios` : `Conta ${contas.find((c) => c.id === contaSel)?.nome}`} · cada anúncio, cada
              vídeo, cada lead
            </p>
          </div>
          <AoVivo atualizadoEm={new Date().toISOString()} />
        </header>

        {exemplo && (
          <div className="mb-4 rounded-2xl border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-200">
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
                <b>Números de exemplo.</b> Para ver os seus, cadastre <code className="text-amber-100">META_ADS_TOKEN</code> na Vercel (token com
                permissão ads_read) e faça um novo deploy.
              </>
            )}
          </div>
        )}

        {contas.length > 1 && (
          <nav className="mb-2 flex gap-1 overflow-x-auto text-xs">
            {[{ id: "todas", nome: "Todas as contas" }, ...contas].map((c) => (
              <Link
                key={c.id}
                href={href({ conta: c.id })}
                className={`whitespace-nowrap rounded-full px-3 py-1.5 font-semibold ring-1 ${
                  c.id === contaSel ? "bg-white text-black ring-white" : "text-zinc-400 ring-white/15"
                }`}
              >
                {c.nome}
              </Link>
            ))}
          </nav>
        )}

        {!exemplo && falhas.length > 0 && (
          <div className="mb-4 rounded-2xl border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-200">
            Não consegui ler: {falhas.map((f) => `${f.conta.nome} (${f.erro})`).join(" · ")}. As outras contas aparecem normalmente.
          </div>
        )}

        <nav className="mb-4 flex gap-1 overflow-x-auto rounded-2xl bg-white/5 p-1 text-sm">
          {PERIODOS.map((p) => (
            <Link
              key={p.valor}
              href={href({ periodo: p.valor })}
              className={`flex-1 whitespace-nowrap rounded-xl px-3 py-2 text-center font-semibold ${
                p.valor === periodo ? "bg-red-500 text-white shadow-lg shadow-red-500/30" : "text-zinc-400"
              }`}
            >
              {p.rotulo}
            </Link>
          ))}
        </nav>

        <section className="mb-5 grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Kpi rotulo="Investido" valor={reais(gasto)} detalhe={`${anuncios.length} anúncios com entrega`} />
          <Kpi rotulo="Pessoas alcançadas" valor={compacto(alcance)} detalhe={gasto ? `${reais((gasto / Math.max(alcance, 1)) * 1000)} por mil` : "—"} />
          <Kpi
            rotulo="Leads no formulário"
            valor={String(leads.length)}
            detalhe={`${leadsQuentes} quentes · ${leadsDeAnuncio} ligados a anúncio`}
            destaque
          />
          <Kpi
            rotulo="Custo por lead quente"
            valor={quentesDeAnuncio && gastoLeads ? reais(gastoLeads / quentesDeAnuncio) : "—"}
            detalhe="o número que mais importa"
            destaque
          />
        </section>

        {decisoes.length > 0 && (
          <Painel titulo="Decisões para hoje" selo={`${decisoes.length} esperando você`}>
            <ul className="divide-y divide-white/5">
              {decisoes.slice(0, 6).map((a) => (
                <li key={a.id} className="flex items-center gap-3 py-2.5">
                  <Letra tipo={a.veredito.tipo} />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-semibold">
                      {a.veredito.titulo}: {a.nome}
                    </div>
                    <div className="text-xs text-zinc-400">{a.veredito.porque}</div>
                  </div>
                  <a
                    href={exemplo ? linkGerenciador(contas[0]?.id ?? "") : linkGerenciador(a.conta, a.id)}
                    target="_blank"
                    rel="noopener"
                    className={`shrink-0 rounded-lg px-3 py-1.5 text-xs font-bold ${COR_BOTAO[a.veredito.tipo]}`}
                  >
                    Abrir ↗
                  </a>
                </li>
              ))}
            </ul>
            <p className="mt-2 text-[11px] text-zinc-500">
              O painel só lê a conta. Pausar ou aumentar verba é você quem faz no Gerenciador (nada muda sozinho).
            </p>
          </Painel>
        )}

        <h2 className="mb-2 mt-6 flex items-center gap-2 text-xs font-bold uppercase tracking-widest text-zinc-400">
          <span className="h-1.5 w-1.5 rounded-full bg-red-500" /> Placar por objetivo
        </h2>
        {segmentos.length === 0 ? (
          <Painel titulo="Sem entrega">
            <p className="text-sm text-zinc-400">Nenhum anúncio gastou neste período. Troque o período acima.</p>
          </Painel>
        ) : (
          <div className="mb-5 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
            {segmentos.map((s) => (
              <CartaoSegmento key={s.segmento} s={s} ativo={s.segmento === segAtivo} href={href({ seg: s.segmento })} />
            ))}
          </div>
        )}

        {atual && (
          <section className="mb-6">
            <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="text-lg font-bold">
                {SEGMENTOS.find((x) => x.id === atual.segmento)?.emoji} {SEGMENTOS.find((x) => x.id === atual.segmento)?.pergunta}
              </h2>
              <span className="text-xs text-zinc-500">
                média do objetivo: {custoTexto(atual.custoMedio, atual.resultado)}
              </span>
            </div>
            <div className="grid gap-3 lg:grid-cols-2">
              {atual.anuncios.map((a, i) => (
                <CartaoAnuncio key={a.id} a={a} posicao={i + 1} custoMedio={atual.custoMedio} exemplo={exemplo} />
              ))}
            </div>
          </section>
        )}

        <Painel titulo="Leads chegando" selo="tempo real">
          {leads.length === 0 ? (
            <p className="text-sm text-zinc-400">Nenhum lead neste período.</p>
          ) : (
            <ul className="divide-y divide-white/5">
              {leads.slice(0, 12).map((l, i) => {
                const id = anuncioDoLead.get(l);
                const anuncio = id ? anuncios.find((a) => a.id === id) : null;
                return (
                  <li key={i} className="flex items-center gap-3 py-2 text-sm">
                    <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${COR_TEMPERATURA[l.temperatura] ?? "bg-zinc-500"}`} />
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-medium">{l.nome}</div>
                      <div className="truncate text-xs text-zinc-500">
                        {l.origem === "atacado" ? "Atacado StarTop" : "Ápice"} · {anuncio ? `veio do anúncio “${anuncio.nome}”` : "origem sem anúncio identificado"}
                      </div>
                    </div>
                    <span className="shrink-0 text-xs tabular-nums text-zinc-500">{haQuanto(l.criado_em)}</span>
                  </li>
                );
              })}
            </ul>
          )}
          <p className="mt-2 text-[11px] text-zinc-500">
            Para ligar lead ao anúncio, use nos parâmetros de URL do anúncio:{" "}
            <code className="text-zinc-300">utm_source=meta&amp;utm_campaign={"{{campaign.id}}"}&amp;utm_content={"{{ad.id}}"}</code>
          </p>
        </Painel>

        <p className="mt-4 text-center text-[11px] text-zinc-600">
          A Meta atualiza os números dos anúncios a cada ~15 minutos; os leads do formulário aparecem na hora. A página se atualiza sozinha a
          cada minuto.
        </p>
      </div>
    </div>
  );
}

const ORDEM_DECISAO: Record<Veredito["tipo"], number> = { pausar: 0, escalar: 1, atencao: 2, manter: 3, aprendendo: 4 };

const COR_VEREDITO: Record<Veredito["tipo"], string> = {
  escalar: "bg-emerald-500/15 text-emerald-300 ring-emerald-500/40",
  manter: "bg-sky-500/10 text-sky-300 ring-sky-500/30",
  aprendendo: "bg-zinc-500/15 text-zinc-300 ring-zinc-500/30",
  atencao: "bg-amber-500/15 text-amber-300 ring-amber-500/40",
  pausar: "bg-red-500/15 text-red-300 ring-red-500/40",
};
const COR_BOTAO: Record<Veredito["tipo"], string> = {
  escalar: "bg-emerald-500 text-black",
  manter: "bg-sky-500 text-black",
  aprendendo: "bg-zinc-600 text-white",
  atencao: "bg-amber-400 text-black",
  pausar: "bg-red-500 text-white",
};
const COR_TEMPERATURA: Record<string, string> = { quente: "bg-red-500", morno: "bg-amber-400", frio: "bg-sky-400" };

function Letra({ tipo }: { tipo: Veredito["tipo"] }) {
  const letra = { escalar: "↑", pausar: "■", atencao: "!", manter: "=", aprendendo: "…" }[tipo];
  return <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-sm font-black ring-1 ${COR_VEREDITO[tipo]}`}>{letra}</span>;
}

function Painel({ titulo, selo, children }: { titulo: string; selo?: string; children: React.ReactNode }) {
  return (
    <section className="mb-5 rounded-2xl bg-white/[0.04] p-4 ring-1 ring-white/10">
      <div className="mb-2 flex items-center justify-between">
        <h2 className="flex items-center gap-2 text-xs font-bold uppercase tracking-widest text-zinc-300">
          <span className="h-1.5 w-1.5 rounded-full bg-red-500" />
          {titulo}
        </h2>
        {selo && <span className="font-mono text-[10px] uppercase tracking-wider text-red-400">{selo}</span>}
      </div>
      {children}
    </section>
  );
}

function Kpi({ rotulo, valor, detalhe, destaque }: { rotulo: string; valor: string; detalhe?: string; destaque?: boolean }) {
  return (
    <div className={`rounded-2xl p-3 ring-1 ${destaque ? "bg-red-500/10 ring-red-500/30" : "bg-white/[0.04] ring-white/10"}`}>
      <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">{rotulo}</div>
      <div className={`mt-1 text-2xl font-extrabold tabular-nums ${destaque ? "text-red-400" : ""}`}>{valor}</div>
      {detalhe && <div className="mt-0.5 text-[11px] text-zinc-500">{detalhe}</div>}
    </div>
  );
}

function CartaoSegmento({ s, ativo, href }: { s: ResumoSegmento; ativo: boolean; href: string }) {
  const info = SEGMENTOS.find((x) => x.id === s.segmento)!;
  const campeao = s.anuncios[0];
  return (
    <Link
      href={href}
      className={`block rounded-2xl p-3 ring-1 transition ${ativo ? "bg-red-500/15 ring-red-500/60" : "bg-white/[0.04] ring-white/10 hover:bg-white/[0.07]"}`}
    >
      <div className="flex items-center justify-between text-xs font-bold uppercase tracking-wider text-zinc-400">
        <span>
          {info.emoji} {info.rotulo}
        </span>
      </div>
      <div className="mt-1 text-lg font-extrabold tabular-nums">
        {compacto(s.resultados)} <span className="text-xs font-medium text-zinc-400">{s.resultado}</span>
      </div>
      <div className="text-[11px] text-zinc-400">
        {reais(s.gasto)} · {custoTexto(s.custoMedio, s.resultado)}
      </div>
      {campeao && campeao.resultados > 0 && <div className="mt-1 truncate text-[11px] text-amber-300">👑 {campeao.nome}</div>}
    </Link>
  );
}

function CartaoAnuncio({ a, posicao, custoMedio, exemplo }: { a: Anuncio & { veredito: Veredito; nota: number }; posicao: number; custoMedio: number | null; exemplo: boolean }) {
  const ativo = a.status === "ACTIVE";
  const relativo = custoMedio && a.custoPorResultado ? a.custoPorResultado / custoMedio : null;
  return (
    <article className={`relative overflow-hidden rounded-2xl bg-white/[0.04] p-4 ring-1 ${posicao === 1 && a.resultados > 0 ? "ring-amber-400/50" : "ring-white/10"}`}>
      <div className="flex gap-3">
        <div className="relative h-24 w-[4.5rem] shrink-0 overflow-hidden rounded-xl bg-gradient-to-br from-red-900/60 to-zinc-900 ring-1 ring-white/10">
          {a.miniatura ? (
            // miniatura vem do CDN da Meta (URL assinada que expira); img simples evita configurar domínios no next/image
            // eslint-disable-next-line @next/next/no-img-element
            <img src={a.miniatura} alt="" className="h-full w-full object-cover" />
          ) : (
            <div className="flex h-full items-center justify-center text-2xl text-white/40">{a.video ? "▶" : "▦"}</div>
          )}
          <span className="absolute left-1 top-1 rounded-md bg-black/70 px-1.5 text-[11px] font-black text-white">
            {posicao === 1 && a.resultados > 0 ? "👑" : `#${posicao}`}
          </span>
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <h3 className="truncate font-bold leading-tight">{a.nome}</h3>
              <p className="truncate text-[11px] text-zinc-500">
                <span className={`mr-1 inline-block h-1.5 w-1.5 rounded-full align-middle ${ativo ? "bg-emerald-400" : "bg-zinc-500"}`} />
                {ativo ? "ativo" : STATUS[a.status] ?? a.status.toLowerCase()} · {a.campanha} · {a.conjunto}
              </p>
            </div>
            <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-bold ring-1 ${COR_VEREDITO[a.veredito.tipo]}`}>{a.veredito.titulo}</span>
          </div>
          <div className="mt-2 flex items-end gap-4">
            <div>
              <div className="text-2xl font-extrabold tabular-nums leading-none">{compacto(a.resultados)}</div>
              <div className="text-[11px] text-zinc-400">{a.resultado}</div>
            </div>
            <div>
              <div className={`text-base font-bold tabular-nums leading-none ${relativo == null ? "" : relativo <= 0.8 ? "text-emerald-400" : relativo >= 1.5 ? "text-red-400" : ""}`}>
                {custoTexto(a.custoPorResultado, a.resultado).split(" por ")[0]}
              </div>
              <div className="text-[11px] text-zinc-400">por {custoTexto(a.custoPorResultado, a.resultado).split(" por ")[1] ?? "resultado"}</div>
            </div>
            <div>
              <div className="text-base font-bold tabular-nums leading-none">{reais(a.gasto)}</div>
              <div className="text-[11px] text-zinc-400">investido</div>
            </div>
          </div>
        </div>
      </div>

      <dl className="mt-3 grid grid-cols-4 gap-1 text-center">
        <Mini rotulo="CTR link" valor={pct(a.ctrLink, 2)} ruim={a.impressoes > 500 && a.ctrLink < 0.01 && a.segmento !== "reconhecimento"} />
        <Mini rotulo="CPM" valor={reais(a.cpm)} />
        <Mini rotulo="Frequência" valor={a.frequencia.toFixed(1)} ruim={a.frequencia > 3} />
        <Mini
          rotulo="Leads quentes"
          valor={a.leads.total ? `${a.leads.quentes}/${a.leads.total}` : "—"}
          detalhe={a.custoPorLeadQuente != null ? `${reais(a.custoPorLeadQuente)} cada` : undefined}
        />
      </dl>

      {a.video && (
        <div className="mt-3">
          <div className="mb-1 flex justify-between text-[11px] text-zinc-400">
            <span>
              Vídeo · gancho <b className={a.video.gancho >= 0.25 ? "text-emerald-400" : "text-red-400"}>{pct(a.video.gancho)}</b> assistem 3 s
            </span>
            <span>{compacto(a.video.thruplay)} ThruPlays</span>
          </div>
          <div className="flex h-10 items-end gap-1">
            {[a.video.gancho, ...a.video.retencao].map((v, i) => (
              <div key={i} className="flex h-full flex-1 flex-col justify-end rounded-sm bg-white/5">
                <div className="w-full rounded-sm bg-gradient-to-t from-red-600 to-red-400" style={{ height: `${Math.max(4, Math.min(100, v * 100 * 2.5))}%` }} />
              </div>
            ))}
          </div>
          <div className="mt-0.5 flex gap-1 text-center text-[10px] text-zinc-500">
            {["3 s", "25%", "50%", "75%", "fim"].map((r, i) => (
              <span key={r} className="flex-1">
                {r} {pct(i === 0 ? a.video!.gancho : a.video!.retencao[i - 1])}
              </span>
            ))}
          </div>
        </div>
      )}

      <p className="mt-3 rounded-xl bg-black/30 p-2 text-xs text-zinc-300">
        <b>{a.veredito.titulo}:</b> {a.veredito.porque}
      </p>
      {!exemplo && (
        <a href={linkGerenciador(a.conta, a.id)} target="_blank" rel="noopener" className="mt-2 inline-block text-xs font-semibold text-red-400">
          Abrir no Gerenciador ↗
        </a>
      )}
    </article>
  );
}

function Mini({ rotulo, valor, detalhe, ruim }: { rotulo: string; valor: string; detalhe?: string; ruim?: boolean }) {
  return (
    <div className="rounded-lg bg-black/25 px-1 py-1.5">
      <dt className="text-[10px] uppercase tracking-wide text-zinc-500">{rotulo}</dt>
      <dd className={`text-sm font-bold tabular-nums ${ruim ? "text-red-400" : ""}`}>{valor}</dd>
      {detalhe && <dd className="text-[10px] text-zinc-500">{detalhe}</dd>}
    </div>
  );
}

const STATUS: Record<string, string> = {
  PAUSED: "pausado",
  CAMPAIGN_PAUSED: "campanha pausada",
  ADSET_PAUSED: "conjunto pausado",
  PENDING_REVIEW: "em análise",
  DISAPPROVED: "reprovado",
  WITH_ISSUES: "com problema",
  ARCHIVED: "arquivado",
};

function haQuanto(iso: string) {
  const min = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (min < 1) return "agora";
  if (min < 60) return `${min} min`;
  if (min < 60 * 24) return `${Math.floor(min / 60)} h`;
  return `${Math.floor(min / 1440)} d`;
}
