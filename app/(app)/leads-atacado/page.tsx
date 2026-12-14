import { Abas, Cartao, Etiqueta, Numero, Pagina, Vazio } from "@/components/ui";
import { consultar, consultarUm } from "@/lib/db";
import { PERGUNTAS_ATACADO, rotuloRespostaAtacado, type CampoAtacado, type RespostasAtacado } from "@/lib/regras/lead-atacado";
import { formatarDataHora } from "@/lib/regras/horario";
import { formatarWhatsapp, linkWhatsapp } from "@/lib/regras/telefone";
import { exigirDono } from "@/lib/sessao";
import { mudarStatusLeadAtacado } from "./acoes";

export const metadata = { title: "Leads do atacado" };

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
  motivo: string | null;
  status: string;
  canal: string;
  utm_campaign: string | null;
  utm_content: string | null;
  clicou_whatsapp_em: string | null;
  segundos_para_responder: number | null;
};

const FILTROS = [
  { valor: "todos", rotulo: "Todos" },
  { valor: "quente", rotulo: "🔥 Quentes" },
  { valor: "morno", rotulo: "Mornos" },
  { valor: "frio", rotulo: "Frios" },
  { valor: "chamaram", rotulo: "✅ Foram pro WhatsApp" },
  { valor: "abertos", rotulo: "Sem retorno" },
];

const CORES = { quente: "bg-red-500/15 text-red-300", morno: "bg-amarelo/15 text-amarelo", frio: "bg-sky-400/15 text-sky-200" };
const STATUS = [
  { valor: "novo", rotulo: "Novo" },
  { valor: "em_contato", rotulo: "Em contato" },
  { valor: "degustacao", rotulo: "Degustação marcada" },
  { valor: "fechado", rotulo: "Fechou" },
  { valor: "perdido", rotulo: "Perdido" },
];

export default async function LeadsAtacado({ searchParams }: PageProps<"/leads-atacado">) {
  await exigirDono();
  const sp = await searchParams;
  const filtro = typeof sp.filtro === "string" && FILTROS.some((f) => f.valor === sp.filtro) ? sp.filtro : "todos";

  const [totais, canais, leads, funil] = await Promise.all([
    consultarUm<{ total: number; quentes: number; fechados: number }>(
      `select count(*)::int as total, count(*) filter (where temperatura = 'quente')::int as quentes,
              count(*) filter (where status = 'fechado')::int as fechados
         from leads_atacado where criado_em > now() - interval '30 days'`,
    ),
    consultar<{ canal: string; total: number; quentes: number }>(
      `select canal, count(*)::int as total, count(*) filter (where temperatura = 'quente')::int as quentes
         from leads_atacado where criado_em > now() - interval '30 days' group by canal order by total desc limit 6`,
    ),
    consultar<Lead>(
      `select id, criado_em, nome, whatsapp, instagram, cidade, respostas, pontuacao, temperatura, motivo, status, canal,
              utm_campaign, utm_content, segundos_para_responder, clicou_whatsapp_em
         from leads_atacado
        where $1 = 'todos' or ($1 = 'abertos' and status = 'novo') or temperatura = $1
           or ($1 = 'chamaram' and clicou_whatsapp_em is not null)
        order by criado_em desc limit 200`,
      [filtro],
    ),
    consultar<{ etapa: string; ordem: number; pararam: number; total: number; concluiram: number }>(
      `select etapa, min(ordem)::int as ordem, count(*)::int as pararam,
              sum(count(*)) over ()::int as total, 0 as concluiram
         from leads_atacado_funil where criado_em > now() - interval '30 days' and not concluiu
        group by etapa
       union all
       select 'concluiu', 999, 0, 0, count(*)::int from leads_atacado_funil where criado_em > now() - interval '30 days' and concluiu
        order by 2`,
    ).catch(() => []),
  ]);
  const concluiram = funil.find((f) => f.etapa === "concluiu")?.concluiram ?? 0;
  const desistencias = funil.filter((f) => f.etapa !== "concluiu");
  const desistiram = desistencias[0]?.total ?? 0;
  const comecaram = concluiram + desistiram;

  const pct = (a: number, b: number) => (b ? `${Math.round((100 * a) / b)}%` : "—");

  return (
    <Pagina titulo="Leads do atacado" voltar="/mais">
      <div className="mb-4 grid grid-cols-3 gap-2">
        <Numero rotulo="Leads (30 dias)" valor={totais?.total ?? 0} />
        <Numero rotulo="Quentes" valor={totais?.quentes ?? 0} detalhe={pct(totais?.quentes ?? 0, totais?.total ?? 0)} destaque />
        <Numero rotulo="Fecharam" valor={totais?.fechados ?? 0} detalhe={pct(totais?.fechados ?? 0, totais?.total ?? 0)} />
      </div>
      {canais.length > 0 && (
        <Cartao className="mb-4 text-sm">
          <div className="mb-1 font-medium text-white/50">De onde vieram (30 dias)</div>
          {canais.map((c) => (
            <div key={c.canal} className="flex justify-between py-0.5">
              <span className="capitalize">{c.canal}</span>
              <span className="tabular-nums">
                {c.total} leads · {c.quentes} quentes
              </span>
            </div>
          ))}
        </Cartao>
      )}
      {comecaram > 0 && (
        <Cartao className="mb-4 text-sm">
          <div className="mb-1 font-medium text-white/50">Onde desistem (30 dias)</div>
          <div className="mb-2">
            {comecaram} começaram · {concluiram} terminaram ({pct(concluiram, comecaram)}) · {desistiram} pararam no meio
          </div>
          {desistencias.map((f) => (
            <div key={f.etapa} className="flex justify-between gap-3 py-0.5">
              <span className="text-white/60">Parou em: {TITULO_ETAPA[f.etapa] ?? f.etapa}</span>
              <span className="whitespace-nowrap tabular-nums">
                {f.pararam} ({pct(f.pararam, comecaram)})
              </span>
            </div>
          ))}
        </Cartao>
      )}
      <Abas itens={FILTROS.map((f) => ({ ...f, href: `/leads-atacado?filtro=${f.valor}` }))} ativo={filtro} />
      {leads.length === 0 ? (
        <Vazio>Nenhum lead aqui ainda. O formulário público fica em /atacado.</Vazio>
      ) : (
        <div className="space-y-3">
          {leads.map((l) => (
            <Cartao key={l.id}>
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="font-semibold">
                    {l.nome}
                    {l.instagram && <span className="font-normal text-white/50"> · {l.instagram}</span>}
                  </div>
                  <div className="text-sm text-white/50">
                    {formatarDataHora(l.criado_em)}
                    {l.cidade && ` · ${l.cidade}`} · {l.canal}
                    {l.utm_campaign && ` · ${l.utm_campaign}`}
                    {l.segundos_para_responder != null && ` · respondeu em ${l.segundos_para_responder}s`}
                  </div>
                </div>
                <div className="flex flex-col items-end gap-1">
                  <Etiqueta cor={CORES[l.temperatura]}>
                    {l.temperatura} · {l.pontuacao}
                  </Etiqueta>
                  {l.clicou_whatsapp_em && <Etiqueta cor="bg-emerald-400/15 text-emerald-300">✅ foi pro WhatsApp</Etiqueta>}
                </div>
              </div>
              <dl className="mt-2 space-y-0.5 text-sm">
                {PERGUNTAS_ATACADO.filter((p) => l.respostas[p.id] != null).map((p) => (
                  <div key={p.id} className="flex gap-2">
                    <dt className="shrink-0 text-white/50">{ROTULOS[p.id]}:</dt>
                    <dd>{rotuloRespostaAtacado(p.id, l.respostas[p.id])}</dd>
                  </div>
                ))}
              </dl>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <a
                  href={linkWhatsapp(l.whatsapp, `Oi, ${l.nome.split(" ")[0]}! Aqui é da StarTop Açaí, recebi suas respostas sobre o atacado.`)}
                  target="_blank"
                  rel="noopener"
                  className="rounded-xl bg-green-600 px-3 py-2 text-sm font-semibold text-white"
                >
                  WhatsApp {formatarWhatsapp(l.whatsapp)}
                </a>
                <form action={mudarStatusLeadAtacado} className="flex items-center gap-1">
                  <input type="hidden" name="id" value={l.id} />
                  <select name="status" defaultValue={l.status} className="min-h-9 rounded-xl border border-white/15 bg-white/[0.06] px-2 text-sm">
                    {STATUS.map((s) => (
                      <option key={s.valor} value={s.valor}>
                        {s.rotulo}
                      </option>
                    ))}
                  </select>
                  <button className="rounded-xl px-2 py-1.5 text-sm font-medium text-violet-300 ring-1 ring-violet-400/40">Salvar</button>
                </form>
              </div>
            </Cartao>
          ))}
        </div>
      )}
    </Pagina>
  );
}

const TITULO_ETAPA: Record<string, string> = {
  nome: "Nome",
  contato: "WhatsApp (último passo)",
  ...Object.fromEntries(PERGUNTAS_ATACADO.map((p) => [p.id, p.titulo])),
};

const ROTULOS: Record<CampoAtacado, string> = {
  loja: "Loja",
  freezer: "Freezer",
  volume: "Por semana",
  prazo: "1º pedido",
  compra: "Compra de",
  problemas: "Dores",
  preferencia: "Quer",
};
