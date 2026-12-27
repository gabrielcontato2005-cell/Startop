import Link from "next/link";
import { Abas, Aviso, Cartao, Etiqueta, Numero, Pagina, Vazio } from "@/components/ui";
import { consultar, consultarUm } from "@/lib/db";
import { formatarDataHora, hojeSP } from "@/lib/regras/horario";
import { rotaDaSemanaAberta } from "@/lib/regras/rota-semanal";
import { formatarWhatsapp } from "@/lib/regras/telefone";
import { exigirEquipe } from "@/lib/sessao";
import { whatsappConfigurado } from "@/lib/whatsapp/api";
import { lerConfigWhatsapp } from "@/lib/whatsapp/processar";
import { iaConfigurada } from "@/lib/whatsapp/vendedor";
import { AtualizarSozinho } from "./atualizar";
import { ETAPAS_WHATSAPP } from "./etapas";

export const metadata = { title: "WhatsApp" };

const FILTROS = [
  { valor: "todas", rotulo: "Todas" },
  { valor: "atencao", rotulo: "🙋 Precisa de você" },
  { valor: "quentes", rotulo: "🔥 Interessados e negociando" },
  { valor: "fechou", rotulo: "✅ Fecharam" },
  { valor: "followup", rotulo: "Em follow-up" },
  { valor: "parados", rotulo: "Encerradas" },
];

type Linha = {
  id: string;
  whatsapp: string;
  nome: string | null;
  loja: string | null;
  cidade: string | null;
  etapa: string;
  origem: string;
  robo_ativo: boolean;
  pausado: boolean;
  nao_lidas: number;
  followups_enviados: number;
  ultima: string | null;
  ultimo_texto: string | null;
  ultimo_autor: string | null;
  degustacao: string | null;
};

export default async function Whatsapp({ searchParams }: PageProps<"/whatsapp">) {
  const u = await exigirEquipe();
  const sp = await searchParams;
  const filtro = typeof sp.filtro === "string" && FILTROS.some((f) => f.valor === sp.filtro) ? sp.filtro : "todas";
  const [cfg, totais, conversas] = await Promise.all([
    lerConfigWhatsapp(),
    consultarUm<{ conversas: number; quentes: number; fecharam: number; respostas: number }>(
      `select count(*) filter (where ultima_entrada_em > now() - interval '7 days')::int as conversas,
              count(*) filter (where etapa in ('interessado', 'negociando'))::int as quentes,
              count(*) filter (where etapa = 'fechou' and atualizado_em > now() - interval '30 days')::int as fecharam,
              (select count(*) from whatsapp_mensagens where autor in ('robo', 'followup') and criado_em > now() - interval '7 days')::int as respostas
         from whatsapp_contatos`,
    ),
    consultar<Linha>(
      `select w.id, w.whatsapp, coalesce(w.nome, w.nome_perfil) as nome, w.loja, w.cidade, w.etapa, w.origem, w.robo_ativo,
              coalesce(w.robo_pausado_ate > now(), false) as pausado, w.nao_lidas, w.followups_enviados,
              greatest(w.ultima_entrada_em, w.ultima_saida_em) as ultima, m.texto as ultimo_texto, m.autor as ultimo_autor,
              (select status from degustacoes d where d.contato_id = w.id and d.status in ('pedida', 'confirmada') order by criado_em desc limit 1) as degustacao
         from whatsapp_contatos w
         left join lateral (select texto, autor from whatsapp_mensagens where contato_id = w.id order by criado_em desc limit 1) m on true
        where case $1
                when 'atencao' then (not w.robo_ativo or w.robo_pausado_ate > now() or w.nao_lidas > 0) and w.etapa <> 'nao_incomodar'
                when 'quentes' then w.etapa in ('interessado', 'negociando')
                when 'fechou' then w.etapa = 'fechou'
                when 'followup' then w.followups_enviados > 0 and w.etapa not in ('fechou', 'perdido', 'nao_incomodar')
                when 'parados' then w.etapa in ('perdido', 'nao_incomodar')
                else true end
        order by greatest(w.ultima_entrada_em, w.ultima_saida_em) desc nulls last limit 200`,
      [filtro],
    ),
  ]);
  const prontos = whatsappConfigurado() && iaConfigurada();
  const degustacoes = (await consultarUm<{ n: number }>(`select count(*)::int as n from degustacoes where status = 'pedida'`))?.n ?? 0;

  return (
    <Pagina
      titulo="WhatsApp"
      voltar="/mais"
      acao={
        <div className="flex gap-2">
          <Link href="/whatsapp/degustacoes" className="whitespace-nowrap rounded-xl px-3 py-2 text-sm font-medium text-violet-200 ring-1 ring-violet-400/40">
            🍨 Degustação{degustacoes ? ` (${degustacoes})` : ""}
          </Link>
          <Link href="/whatsapp/feedbacks" className="whitespace-nowrap rounded-xl px-3 py-2 text-sm font-medium text-violet-200 ring-1 ring-violet-400/40">
            💬 Elogios e reclamações
          </Link>
          {u.perfil === "dono" && (
            <Link href="/whatsapp/primeira" className="whitespace-nowrap rounded-xl px-3 py-2 text-sm font-medium text-violet-200 ring-1 ring-violet-400/40">
              👋 1ª mensagem
            </Link>
          )}
          {u.perfil === "dono" && rotaDaSemanaAberta(hojeSP()) && (
            <Link href="/whatsapp/rota" className="whitespace-nowrap rounded-xl px-3 py-2 text-sm font-medium text-violet-200 ring-1 ring-violet-400/40">
              🚚 Avisar da rota
            </Link>
          )}
          {u.perfil === "dono" && (
            <Link href="/whatsapp/config" className="whitespace-nowrap rounded-xl px-3 py-2 text-sm font-medium text-violet-200 ring-1 ring-violet-400/40">
              ⚙️ Robô
            </Link>
          )}
        </div>
      }
    >
      <AtualizarSozinho />
      <div className="mb-3">
        {!prontos ? (
          <Aviso tipo="alerta">O vendedor ainda não está ligado ao WhatsApp. Falta configurar as chaves na Vercel (veja em ⚙️ Robô).</Aviso>
        ) : cfg.robo_ligado ? (
          <Aviso tipo="ok">
            🤖 Vendedor ligado, respondendo 24 h. Follow-up diário {cfg.followup_ligado ? `ligado (até ${cfg.followup_max} mensagens)` : "desligado"}.
          </Aviso>
        ) : (
          <Aviso tipo="alerta">🤖 Vendedor desligado: as mensagens chegam aqui e a equipe responde.</Aviso>
        )}
      </div>
      <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Numero rotulo="Conversas (7 dias)" valor={totais?.conversas ?? 0} />
        <Numero rotulo="Interessados" valor={totais?.quentes ?? 0} destaque />
        <Numero rotulo="Fecharam (30 dias)" valor={totais?.fecharam ?? 0} />
        <Numero rotulo="Msgs do robô (7 dias)" valor={totais?.respostas ?? 0} />
      </div>
      <Abas itens={FILTROS.map((f) => ({ ...f, href: `/whatsapp?filtro=${f.valor}` }))} ativo={filtro} />
      {conversas.length === 0 ? (
        <Vazio>Nenhuma conversa aqui ainda.</Vazio>
      ) : (
        <Cartao className="divide-y divide-white/5 p-0">
          {conversas.map((c) => {
            const e = ETAPAS_WHATSAPP[c.etapa] ?? ETAPAS_WHATSAPP.novo;
            return (
              <Link key={c.id} href={`/whatsapp/${c.id}`} className="block px-4 py-3 active:bg-white/[0.03]">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="truncate font-semibold">
                      {c.nome || formatarWhatsapp(c.whatsapp)}
                      {c.loja && <span className="font-normal text-white/50"> · {c.loja}</span>}
                    </div>
                    <div className="truncate text-sm text-white/55">
                      {c.ultimo_autor === "robo" ? "🤖 " : c.ultimo_autor === "equipe" ? "👤 " : c.ultimo_autor === "followup" ? "🔁 " : ""}
                      {c.ultimo_texto ?? ""}
                    </div>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1">
                    <span className="text-xs text-white/40">{formatarDataHora(c.ultima)}</span>
                    <div className="flex gap-1">
                      {c.degustacao && <Etiqueta cor="bg-amarelo/15 text-amarelo">🍨 {c.degustacao === "pedida" ? "agendar" : "agendada"}</Etiqueta>}
                      {c.nao_lidas > 0 && <Etiqueta cor="bg-green-600 text-white">{c.nao_lidas}</Etiqueta>}
                      {(!c.robo_ativo || c.pausado) && <Etiqueta cor="bg-orange-400/15 text-orange-200">👤 equipe</Etiqueta>}
                      <Etiqueta cor={e.cor}>{e.nome}</Etiqueta>
                    </div>
                  </div>
                </div>
              </Link>
            );
          })}
        </Cartao>
      )}
    </Pagina>
  );
}
