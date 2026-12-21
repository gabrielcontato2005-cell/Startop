import Link from "next/link";
import { Cartao, Etiqueta, Vazio } from "@/components/ui";
import VigiaLeads from "@/components/vigia-leads";
import { consultar } from "@/lib/db";
import { contasAnuncios, lerTrafego, linkGerenciador, tokenDaConta } from "@/lib/meta-ads";
import { hojeSP, somarDias } from "@/lib/regras/horario";
import { rotuloRespostaAtacado, type RespostasAtacado } from "@/lib/regras/lead-atacado";
import { formatarWhatsapp, linkWhatsapp } from "@/lib/regras/telefone";
import { reais } from "@/lib/regras/trafego";
import { exigirDono } from "@/lib/sessao";
import { mudarStatusLeadAtacado } from "../leads-atacado/acoes";

export const metadata = { title: "Leads ao vivo" };

// Leads do atacado chegando na hora, cada um com o anúncio da Meta de onde veio.
// A tela olha o banco a cada 5 s (VigiaLeads) e se recarrega quando entra lead novo; os números da Meta
// (gasto e custo por lead de hoje) vêm da Marketing API, que a Meta atualiza a cada ~15 min.

type Lead = {
  id: string;
  criado_em: string;
  nome: string;
  whatsapp: string;
  instagram: string | null;
  cidade: string | null;
  respostas: RespostasAtacado;
  pontuacao: number;
  temperatura: "quente" | "morno" | "frio";
  status: string;
  canal: string;
  utm_campaign: string | null;
  utm_content: string | null;
  clicou_whatsapp_em: string | null;
};

type Anuncio = { id: string; nome: string; campanhaId: string; campanha: string; gasto: number; miniatura: string | null; conta: string };

const CORES = { quente: "bg-red-500/15 text-red-300", morno: "bg-amarelo/15 text-amarelo", frio: "bg-sky-400/15 text-sky-200" };
const PONTO = { quente: "bg-red-500", morno: "bg-amarelo", frio: "bg-sky-400" };
const STATUS = [
  { valor: "novo", rotulo: "Novo" },
  { valor: "em_contato", rotulo: "Em contato" },
  { valor: "degustacao", rotulo: "Degustação marcada" },
  { valor: "fechado", rotulo: "Fechou" },
  { valor: "perdido", rotulo: "Perdido" },
];

const inicioDoDia = (d: string) => new Date(`${d}T00:00:00-03:00`).toISOString();

/** Anúncios da Meta: os de 30 dias dão nome e miniatura aos leads; os de hoje dão o gasto de hoje. */
async function lerMeta(): Promise<{ ligada: boolean; erro: string | null; anuncios: Map<string, Anuncio>; gastoHoje: Map<string, number> }> {
  const contas = contasAnuncios().filter((c) => tokenDaConta(c.id));
  const anuncios = new Map<string, Anuncio>();
  const gastoHoje = new Map<string, number>();
  if (!contas.length) return { ligada: false, erro: null, anuncios, gastoHoje };
  const [mes, hoje] = await Promise.all([lerTrafego(contas, "30d"), lerTrafego(contas, "hoje")]);
  for (const r of [mes, hoje]) {
    for (const l of r.linhas) {
      anuncios.set(l.ad_id, {
        id: l.ad_id,
        nome: l.ad_name,
        campanhaId: l.campaign_id,
        campanha: l.campaign_name,
        gasto: 0,
        miniatura: r.info.get(l.ad_id)?.miniatura ?? anuncios.get(l.ad_id)?.miniatura ?? null,
        conta: l.conta ?? contas[0].id,
      });
    }
  }
  for (const l of hoje.linhas) gastoHoje.set(l.ad_id, Number(l.spend ?? 0));
  const erro = hoje.falhas.length === contas.length ? hoje.falhas.map((f) => f.erro).join(" · ") : null;
  return { ligada: true, erro, anuncios, gastoHoje };
}

/** Anúncio do lead: pelo utm_content (id do anúncio) ou, se a campanha só tem um anúncio, pela campanha. */
function anuncioDoLead(l: Pick<Lead, "utm_content" | "utm_campaign">, anuncios: Map<string, Anuncio>): Anuncio | null {
  const c = (l.utm_content ?? "").trim();
  if (c && anuncios.has(c)) return anuncios.get(c)!;
  const camp = (l.utm_campaign ?? "").trim();
  if (!camp) return null;
  const daCampanha = [...anuncios.values()].filter((a) => a.campanhaId === camp);
  return daCampanha.length === 1 ? daCampanha[0] : null;
}

export default async function LeadsAoVivo() {
  await exigirDono();
  const hoje = hojeSP();
  const ontem = somarDias(hoje, -1);
  const agora = new Date();
  const mesmaHoraOntem = new Date(agora.getTime() - 86400000).toISOString();

  const [leads, leadsHoje, porHora, comparacao, meta] = await Promise.all([
    consultar<Lead>(
      `select id, to_json(criado_em) #>> '{}' as criado_em, nome, whatsapp, instagram, cidade, respostas, pontuacao, temperatura, status, canal,
              utm_campaign, utm_content, clicou_whatsapp_em::text
         from leads_atacado order by criado_em desc limit 40`,
    ).catch(() => [] as Lead[]),
    // todos os de hoje (só o que o ranking usa), mesmo quando passam dos 40 do feed
    consultar<Pick<Lead, "utm_content" | "utm_campaign" | "canal" | "temperatura">>(
      `select utm_content, utm_campaign, canal, temperatura from leads_atacado where criado_em >= $1`,
      [inicioDoDia(hoje)],
    ).catch(() => []),
    consultar<{ dia: string; hora: number; total: number; quentes: number }>(
      `select (criado_em at time zone 'America/Sao_Paulo')::date::text as dia,
              extract(hour from criado_em at time zone 'America/Sao_Paulo')::int as hora,
              count(*)::int as total, count(*) filter (where temperatura = 'quente')::int as quentes
         from leads_atacado where criado_em >= $1 group by 1, 2`,
      [inicioDoDia(ontem)],
    ).catch(() => []),
    consultar<{ hoje: number; quentes: number; ontem_ate_agora: number }>(
      `select count(*) filter (where criado_em >= $1)::int as hoje,
              count(*) filter (where criado_em >= $1 and temperatura = 'quente')::int as quentes,
              count(*) filter (where criado_em >= $2 and criado_em < $3)::int as ontem_ate_agora
         from leads_atacado where criado_em >= $2`,
      [inicioDoDia(hoje), inicioDoDia(ontem), mesmaHoraOntem],
    ).catch(() => [{ hoje: 0, quentes: 0, ontem_ate_agora: 0 }]),
    lerMeta().catch((e: unknown) => ({
      ligada: true,
      erro: e instanceof Error ? e.message : String(e),
      anuncios: new Map<string, Anuncio>(),
      gastoHoje: new Map<string, number>(),
    })),
  ]);

  const n = comparacao[0] ?? { hoje: 0, quentes: 0, ontem_ate_agora: 0 };
  const gastoTotalHoje = [...meta.gastoHoje.values()].reduce((s, v) => s + v, 0);
  const custoLead = n.hoje && gastoTotalHoje ? gastoTotalHoje / n.hoje : null;
  const custoQuente = n.quentes && gastoTotalHoje ? gastoTotalHoje / n.quentes : null;
  const ultimo = leads[0];

  // ranking de hoje: leads por anúncio + gasto do anúncio hoje
  const ranking = new Map<string, { anuncio: Anuncio | null; chave: string; leads: number; quentes: number }>();
  for (const l of leadsHoje) {
    const a = anuncioDoLead(l, meta.anuncios);
    const chave = a?.id ?? l.utm_content?.trim() ?? (l.canal === "anuncio" || l.canal === "meta" ? "meta-sem-id" : "fora");
    const r = ranking.get(chave) ?? { anuncio: a, chave, leads: 0, quentes: 0 };
    r.leads++;
    if (l.temperatura === "quente") r.quentes++;
    ranking.set(chave, r);
  }
  for (const [id, gasto] of meta.gastoHoje) {
    if (gasto > 0 && !ranking.has(id)) ranking.set(id, { anuncio: meta.anuncios.get(id) ?? null, chave: id, leads: 0, quentes: 0 });
  }
  const linhasRanking = [...ranking.values()].sort((a, b) => b.leads - a.leads || (meta.gastoHoje.get(b.chave) ?? 0) - (meta.gastoHoje.get(a.chave) ?? 0));

  const horaAgora = Number(new Intl.DateTimeFormat("en-GB", { hour: "2-digit", hour12: false, timeZone: "America/Sao_Paulo" }).format(agora)) % 24;
  const horas = Array.from({ length: 24 }, (_, h) => ({
    h,
    hoje: porHora.find((p) => p.dia === hoje && p.hora === h),
    ontem: porHora.find((p) => p.dia === ontem && p.hora === h)?.total ?? 0,
  }));
  const maxHora = Math.max(1, ...horas.map((x) => Math.max(x.hoje?.total ?? 0, x.ontem)));
  const conta = contasAnuncios()[0]?.id ?? "";
  const diferenca = n.hoje - n.ontem_ate_agora;

  return (
    <div className="w-full max-w-6xl px-4 pb-28 pt-4 lg:px-8 lg:pb-10 lg:pt-6">
      <header className="mb-4 flex flex-wrap items-center gap-3">
        <h1 className="flex-1 text-2xl font-extrabold tracking-tight lg:text-3xl">Leads ao vivo</h1>
        <VigiaLeads />
      </header>

      {!meta.ligada && (
        <div className="mb-4 rounded-2xl bg-amarelo/10 p-3 text-sm text-amarelo ring-1 ring-amarelo/30">
          Os leads chegam na hora, mas o nome do anúncio e o gasto precisam do <code>META_ADS_TOKEN</code> na Vercel (o mesmo da Sala de tráfego).
        </div>
      )}
      {meta.erro && (
        <div className="mb-4 rounded-2xl bg-red-500/10 p-3 text-sm text-red-200 ring-1 ring-red-500/40">
          <b>A Meta recusou a leitura:</b> {meta.erro}. Os leads continuam chegando; só faltam nome do anúncio e gasto.
        </div>
      )}

      {/* números de hoje */}
      <section className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Grande rotulo="Leads hoje" valor={String(n.hoje)} detalhe={`${diferenca >= 0 ? "+" : ""}${diferenca} vs ontem até esta hora`} cor={diferenca >= 0 ? "text-emerald-300" : "text-red-300"} destaque />
        <Grande rotulo="🔥 Quentes hoje" valor={String(n.quentes)} detalhe={n.hoje ? `${Math.round((n.quentes / n.hoje) * 100)}% dos leads` : "—"} />
        <Grande rotulo="Gasto na Meta hoje" valor={meta.ligada && !meta.erro ? reais(gastoTotalHoje) : "—"} detalhe="Meta atualiza a cada ~15 min" />
        <Grande rotulo="Custo por lead" valor={custoLead != null ? reais(custoLead) : "—"} detalhe={custoQuente != null ? `${reais(custoQuente)} por quente` : "gasto ÷ leads de hoje"} />
        <Grande
          largo
          rotulo="Último lead"
          valor={ultimo ? haQuanto(ultimo.criado_em) : "—"}
          detalhe={ultimo ? `${ultimo.nome.split(" ")[0]} · ${ultimo.temperatura}` : "nenhum ainda"}
        />
      </section>

      <div className="grid gap-4 lg:grid-cols-[1fr_22rem]">
        {/* feed */}
        <section>
          <h2 className="mb-2 flex items-center gap-2 text-sm font-bold uppercase tracking-wider text-white/50">
            Chegando agora <span className="h-1.5 w-1.5 rounded-full bg-red-500" />
          </h2>
          {leads.length === 0 ? (
            <Vazio>Nenhum lead ainda. Assim que alguém responder o formulário do atacado, aparece aqui na hora.</Vazio>
          ) : (
            <ul className="space-y-2">
              {leads.map((l, i) => {
                const a = anuncioDoLead(l, meta.anuncios);
                const recente = agora.getTime() - new Date(l.criado_em).getTime() < 10 * 60000;
                return (
                  <li key={l.id}>
                    <Cartao className={`p-3 ${i === 0 && recente ? "bg-amarelo/10 ring-amarelo/50" : ""}`}>
                      <div className="flex items-start gap-3">
                        <Miniatura src={a?.miniatura ?? null} />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${PONTO[l.temperatura]}`} />
                            <span className="truncate font-semibold">{l.nome}</span>
                            {recente && <span className="rounded bg-red-500 px-1.5 py-0.5 text-[10px] font-black text-white">NOVO</span>}
                            <span className="ml-auto shrink-0 text-xs tabular-nums text-white/40">{haQuanto(l.criado_em)}</span>
                          </div>
                          <div className="truncate text-xs text-white/55">
                            {a ? (
                              <>
                                <span className="text-sky-400">∞</span> {a.nome} · {a.campanha}
                              </>
                            ) : l.utm_content ? (
                              <>
                                <span className="text-sky-400">∞</span> Anúncio da Meta …{l.utm_content.slice(-6)}
                              </>
                            ) : l.canal === "anuncio" || l.canal === "meta" ? (
                              "Veio da Meta (anúncio sem id no link)"
                            ) : (
                              `Origem: ${l.canal}`
                            )}
                          </div>
                          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-white/60">
                            <Etiqueta cor={CORES[l.temperatura]}>
                              {l.temperatura} · {l.pontuacao}
                            </Etiqueta>
                            {l.cidade && <span>📍 {l.cidade}</span>}
                            {l.respostas.loja && <span>· {rotuloRespostaAtacado("loja", l.respostas.loja)}</span>}
                            {l.respostas.volume && <span>· {rotuloRespostaAtacado("volume", l.respostas.volume)}</span>}
                            {l.clicou_whatsapp_em && <Etiqueta cor="bg-emerald-400/15 text-emerald-300">✅ foi pro WhatsApp</Etiqueta>}
                          </div>
                          <div className="mt-2 flex flex-wrap items-center gap-2">
                            <a
                              href={linkWhatsapp(l.whatsapp, `Oi, ${l.nome.split(" ")[0]}! Aqui é da StarTop Açaí, recebi suas respostas sobre o atacado.`)}
                              target="_blank"
                              rel="noopener"
                              className="rounded-xl bg-green-600 px-3 py-1.5 text-xs font-semibold text-white"
                            >
                              WhatsApp {formatarWhatsapp(l.whatsapp)}
                            </a>
                            <form action={mudarStatusLeadAtacado} className="flex items-center gap-1">
                              <input type="hidden" name="id" value={l.id} />
                              <select name="status" defaultValue={l.status} className="min-h-8 rounded-xl border border-white/15 bg-white/[0.06] px-2 text-xs">
                                {STATUS.map((s) => (
                                  <option key={s.valor} value={s.valor}>
                                    {s.rotulo}
                                  </option>
                                ))}
                              </select>
                              <button className="rounded-xl px-2 py-1 text-xs font-medium text-violet-300 ring-1 ring-violet-400/40">Salvar</button>
                            </form>
                          </div>
                        </div>
                      </div>
                    </Cartao>
                  </li>
                );
              })}
            </ul>
          )}
          <p className="mt-3 text-xs text-white/40">
            Mostrando os 40 mais recentes. Todos, com as respostas completas, em{" "}
            <Link href="/leads-atacado" className="text-violet-300 underline">
              Leads do atacado
            </Link>
            .
          </p>
        </section>

        <aside className="space-y-4">
          {/* por hora */}
          <Cartao>
            <div className="mb-2 flex items-center justify-between text-sm">
              <span className="font-semibold">Leads por hora</span>
              <span className="text-xs text-white/45">
                <span className="mr-1 inline-block h-2 w-2 rounded-sm bg-amarelo" />
                hoje <span className="ml-2 mr-1 inline-block h-2 w-2 rounded-sm bg-white/20" />
                ontem
              </span>
            </div>
            <div className="flex h-28 items-end gap-[3px]">
              {horas.map(({ h, hoje: x, ontem: o }) => (
                <div key={h} className="relative flex h-full flex-1 items-end" title={`${h}h: ${x?.total ?? 0} hoje, ${o} ontem`}>
                  <div className="absolute bottom-0 w-full rounded-t bg-white/15" style={{ height: `${(o / maxHora) * 100}%` }} />
                  <div
                    className={`relative w-full rounded-t ${h === horaAgora ? "bg-amarelo" : "bg-amarelo/70"}`}
                    style={{ height: `${((x?.total ?? 0) / maxHora) * 100}%` }}
                  />
                </div>
              ))}
            </div>
            <div className="mt-1 flex justify-between text-[10px] text-white/35">
              <span>0h</span>
              <span>6h</span>
              <span>12h</span>
              <span>18h</span>
              <span>23h</span>
            </div>
          </Cartao>

          {/* ranking */}
          <Cartao>
            <div className="mb-2 text-sm font-semibold">Anúncios hoje</div>
            {linhasRanking.length === 0 ? (
              <p className="text-sm text-white/50">Nenhum lead nem gasto hoje ainda.</p>
            ) : (
              <ul className="space-y-2.5">
                {linhasRanking.slice(0, 8).map((r) => {
                  const gasto = meta.gastoHoje.get(r.chave) ?? 0;
                  const nome = r.anuncio?.nome ?? (r.chave === "fora" ? "Fora de anúncio" : r.chave === "meta-sem-id" ? "Meta (sem id no link)" : `Anúncio da Meta …${r.chave.slice(-6)}`);
                  return (
                    <li key={r.chave} className="flex items-center gap-2.5 text-sm">
                      <Miniatura src={r.anuncio?.miniatura ?? null} pequena />
                      <div className="min-w-0 flex-1">
                        {r.anuncio ? (
                          <a href={linkGerenciador(r.anuncio.conta, r.anuncio.id)} target="_blank" rel="noopener" className="block truncate font-semibold hover:underline">
                            {nome}
                          </a>
                        ) : (
                          <div className="truncate font-semibold">{nome}</div>
                        )}
                        <div className="text-xs text-white/50">
                          {gasto > 0 ? `${reais(gasto)} · ` : ""}
                          {r.leads && gasto ? `${reais(gasto / r.leads)}/lead` : r.leads ? "sem gasto hoje" : "nenhum lead ainda"}
                        </div>
                      </div>
                      <div className="text-right">
                        <div className="text-lg font-extrabold tabular-nums">{r.leads}</div>
                        {r.quentes > 0 && <div className="text-[10px] text-red-300">🔥 {r.quentes}</div>}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
            <a href={linkGerenciador(conta)} target="_blank" rel="noopener" className="mt-3 block text-center text-xs font-semibold text-sky-300">
              ∞ Abrir no Gerenciador de Anúncios
            </a>
          </Cartao>
        </aside>
      </div>
    </div>
  );
}

function Grande({ rotulo, valor, detalhe, cor, destaque, largo }: { rotulo: string; valor: string; detalhe: string; cor?: string; destaque?: boolean; largo?: boolean }) {
  return (
    <Cartao className={`${destaque ? "bg-gradient-to-br from-amarelo/25 to-amarelo/5 ring-amarelo/60" : ""} ${largo ? "col-span-2 lg:col-span-1" : ""}`}>
      <div className="text-xs text-white/60">{rotulo}</div>
      <div className={`mt-1 whitespace-nowrap text-2xl font-extrabold tabular-nums ${destaque ? "text-amarelo" : ""}`}>{valor}</div>
      <div className={`mt-0.5 text-xs ${cor ?? "text-white/50"}`}>{detalhe}</div>
    </Cartao>
  );
}

function Miniatura({ src, pequena }: { src: string | null; pequena?: boolean }) {
  const tam = pequena ? "h-9 w-9" : "h-14 w-14";
  return src ? (
    // miniatura vem do CDN da Meta (URL assinada que expira); img simples evita configurar domínios no next/image
    // eslint-disable-next-line @next/next/no-img-element
    <img src={src} alt="" className={`${tam} shrink-0 rounded-lg object-cover ring-1 ring-white/10`} />
  ) : (
    <div className={`${tam} flex shrink-0 items-center justify-center rounded-lg bg-white/5 text-white/30 ring-1 ring-white/10`}>∞</div>
  );
}

function haQuanto(iso: string) {
  const min = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (min < 1) return "agora";
  if (min < 60) return `há ${min} min`;
  if (min < 60 * 24) return `há ${Math.floor(min / 60)} h`;
  return `há ${Math.floor(min / 1440)} d`;
}
