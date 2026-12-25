import { notFound } from "next/navigation";
import { Aviso, Cartao, Etiqueta, Pagina, classeCampo } from "@/components/ui";
import { consultar, consultarUm } from "@/lib/db";
import { ehUuid } from "@/lib/dados";
import { formatarDataHora } from "@/lib/regras/horario";
import { formatarWhatsapp, linkWhatsapp } from "@/lib/regras/telefone";
import { exigirEquipe } from "@/lib/sessao";
import { lerConfigWhatsapp } from "@/lib/whatsapp/processar";
import { enviarModeloManual, mudarEtapa, mudarRoboConversa, resolverReclamacao, responderManual } from "../acoes";
import { AtualizarSozinho } from "../atualizar";
import { ETAPAS_WHATSAPP } from "../etapas";

export const metadata = { title: "Conversa" };

type Contato = {
  id: string;
  whatsapp: string;
  nome: string | null;
  nome_perfil: string | null;
  loja: string | null;
  cidade: string | null;
  etapa: string;
  origem: string;
  robo_ativo: boolean;
  robo_pausado_ate: string | null;
  reclamacao_aberta: boolean;
  pausado: boolean;
  observacoes: string | null;
  followups_enviados: number;
  janela_aberta: boolean;
  anuncio: { headline?: string; source_url?: string } | null;
};

type Mensagem = { id: string; direcao: string; autor: string; tipo: string; texto: string | null; criado_em: string; status: string | null; erro: string | null; tem_midia: boolean };

const AUTOR: Record<string, string> = { robo: "🤖 Robô", equipe: "👤 Equipe", followup: "🔁 Follow-up", cliente: "" };

export default async function Conversa({ params, searchParams }: PageProps<"/whatsapp/[id]">) {
  await exigirEquipe();
  const { id } = await params;
  const sp = await searchParams;
  if (!ehUuid(id)) notFound();
  const c = await consultarUm<Contato>(
    `select id, whatsapp, nome, nome_perfil, loja, cidade, etapa, origem, robo_ativo, robo_pausado_ate, reclamacao_aberta,
            coalesce(robo_pausado_ate > now(), false) as pausado, observacoes, followups_enviados, anuncio,
            coalesce(ultima_entrada_em > now() - interval '24 hours', false) as janela_aberta
       from whatsapp_contatos where id = $1`,
    [id],
  );
  if (!c) notFound();
  const mensagens = await consultar<Mensagem>(
    `select * from (select id, direcao, autor, tipo, texto, criado_em, status, erro,
              (direcao = 'entrada' and midia_id is not null) as tem_midia from whatsapp_mensagens where contato_id = $1 order by criado_em desc limit 300) x
      order by criado_em`,
    [id],
  );
  if (mensagens.length) await consultar(`update whatsapp_contatos set nao_lidas = 0 where id = $1 and nao_lidas > 0`, [id]);
  const roboFalando = c.robo_ativo && !c.pausado;
  const cfg = await lerConfigWhatsapp();
  const modelos = [...new Set([...cfg.followup_modelos.split(","), cfg.modelo_formulario].map((m) => m.trim()).filter(Boolean))];

  return (
    <Pagina titulo={c.nome || c.nome_perfil || formatarWhatsapp(c.whatsapp)} voltar="/whatsapp">
      <AtualizarSozinho segundos={8} />
      <Cartao className="mb-3 text-sm">
        <div className="flex flex-wrap items-center gap-2">
          <a href={linkWhatsapp(c.whatsapp, "")} target="_blank" rel="noopener" className="font-medium text-green-400">
            {formatarWhatsapp(c.whatsapp)}
          </a>
          {c.loja && <span className="text-white/60">· {c.loja}</span>}
          {c.cidade && <span className="text-white/60">· {c.cidade}</span>}
          <Etiqueta cor="bg-white/10 text-white/70">
            {c.origem === "formulario" ? "veio do formulário" : c.origem === "anuncio" ? "veio de anúncio" : "chamou no WhatsApp"}
          </Etiqueta>
          {c.followups_enviados > 0 && <Etiqueta cor="bg-white/10 text-white/70">{c.followups_enviados} follow-up(s)</Etiqueta>}
        </div>
        {c.anuncio?.headline && <div className="mt-1 text-white/50">Anúncio: {c.anuncio.headline}</div>}
        {c.observacoes && <div className="mt-2 whitespace-pre-line text-white/70">📝 {c.observacoes}</div>}
        {c.reclamacao_aberta && (
          <form action={resolverReclamacao} className="mt-2 flex flex-wrap items-center gap-2 rounded-xl bg-red-500/10 p-2 ring-1 ring-red-400/30">
            <input type="hidden" name="id" value={c.id} />
            <span className="text-red-200">⚠️ Reclamação em aberto: sem follow-up até resolver.</span>
            <button className="rounded-xl px-3 py-1.5 text-sm font-semibold text-red-100 ring-1 ring-red-300/50">Marcar como resolvida</button>
          </form>
        )}
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <form action={mudarEtapa} className="flex items-center gap-1">
            <input type="hidden" name="id" value={c.id} />
            <select name="etapa" defaultValue={c.etapa} className="min-h-9 rounded-xl border border-white/15 bg-white/[0.06] px-2 text-sm">
              {Object.entries(ETAPAS_WHATSAPP).map(([v, e]) => (
                <option key={v} value={v}>
                  {e.nome}
                </option>
              ))}
            </select>
            <button className="rounded-xl px-2 py-1.5 text-sm font-medium text-violet-300 ring-1 ring-violet-400/40">Salvar</button>
          </form>
          <form action={mudarRoboConversa}>
            <input type="hidden" name="id" value={c.id} />
            <input type="hidden" name="acao" value={roboFalando ? "desligar" : "ligar"} />
            <button
              className={`rounded-xl px-3 py-1.5 text-sm font-semibold ${
                roboFalando ? "bg-orange-400/15 text-orange-200 ring-1 ring-orange-400/40" : "bg-emerald-400/15 text-emerald-200 ring-1 ring-emerald-400/40"
              }`}
            >
              {roboFalando ? "👤 Assumir conversa (desligar robô)" : "🤖 Devolver para o robô"}
            </button>
          </form>
        </div>
        {!roboFalando && (
          <div className="mt-2 text-xs text-orange-200/80">
            {!c.robo_ativo ? "Robô desligado nesta conversa." : `Robô pausado até ${formatarDataHora(c.robo_pausado_ate)} (a equipe respondeu).`}
          </div>
        )}
      </Cartao>

      <div className="mb-3 space-y-2">
        {mensagens.map((m) => {
          const saida = m.direcao === "saida";
          const foto = m.tem_midia && m.tipo === "image";
          const audio = m.tem_midia && m.tipo === "audio";
          return (
            <div key={m.id} className={`flex ${saida ? "justify-end" : "justify-start"}`}>
              <div
                className={`max-w-[85%] rounded-2xl px-3 py-2 text-[15px] ${
                  saida ? (m.autor === "equipe" ? "bg-violet-600/40" : "bg-emerald-700/40") : "bg-white/[0.07]"
                }`}
              >
                {AUTOR[m.autor] && <div className="mb-0.5 text-[11px] font-semibold text-white/50">{AUTOR[m.autor]}</div>}
                {audio && <audio controls preload="none" src={`/whatsapp/midia/${m.id}`} className="my-1 h-11 w-64 max-w-full" />}
                {foto && (
                  <a href={`/whatsapp/midia/${m.id}`} target="_blank" rel="noopener" className="my-1 block">
                    {/* eslint-disable-next-line @next/next/no-img-element -- foto particular, exige login */}
                    <img src={`/whatsapp/midia/${m.id}`} alt="Foto do cliente (não carregou: pode ter expirado na Meta)" className="max-h-96 rounded-xl" />
                  </a>
                )}
                {!(foto && (!m.texto || m.texto === "[foto]")) && (
                  <div className="whitespace-pre-wrap break-words">{m.texto || `[${m.tipo}]`}</div>
                )}
                <div className="mt-0.5 text-right text-[11px] text-white/40">
                  {formatarDataHora(m.criado_em)}
                  {saida && m.status && ` · ${m.status === "read" ? "lida" : m.status === "delivered" ? "entregue" : m.status === "failed" ? "falhou" : "enviada"}`}
                </div>
                {m.erro && <div className="mt-1 text-xs text-red-300">⚠️ {m.erro}</div>}
              </div>
            </div>
          );
        })}
      </div>

      {sp.erro === "janela" && (
        <div className="mb-2">
          <Aviso tipo="erro">Passou de 24 h desde a última mensagem do cliente: a Meta só deixa mandar modelo aprovado. O follow-up diário faz isso sozinho.</Aviso>
        </div>
      )}
      {sp.erro === "envio" && (
        <div className="mb-2">
          <Aviso tipo="erro">Não deu para enviar. Veja o erro na mensagem acima.</Aviso>
        </div>
      )}
      {!c.janela_aberta && modelos.length > 0 && (
        <Cartao className="mb-2 text-sm">
          <form action={enviarModeloManual} className="flex flex-wrap items-center gap-2">
            <input type="hidden" name="id" value={c.id} />
            <span className="text-white/60">Reabrir conversa com modelo aprovado:</span>
            <select name="modelo" className="min-h-9 rounded-xl border border-white/15 bg-white/[0.06] px-2 text-sm">
              {modelos.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
            <button className="rounded-xl px-3 py-1.5 font-medium text-violet-300 ring-1 ring-violet-400/40">Enviar modelo</button>
          </form>
        </Cartao>
      )}
      <Cartao className="sticky bottom-24 bg-roxo-escuro/95 lg:bottom-4">
        <form action={responderManual} className="flex items-end gap-2">
          <input type="hidden" name="id" value={c.id} />
          <textarea
            name="texto"
            rows={2}
            required
            placeholder={c.janela_aberta ? "Responder como equipe (o robô pausa nesta conversa)" : "Mais de 24 h sem mensagem do cliente: só modelo aprovado"}
            className={`${classeCampo} py-2`}
          />
          <button className="min-h-11 rounded-xl bg-green-600 px-4 font-semibold text-white">Enviar</button>
        </form>
      </Cartao>
    </Pagina>
  );
}
