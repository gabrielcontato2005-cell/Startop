import { Aviso, Botao, Cartao, Pagina, classeCampo } from "@/components/ui";
import { consultar, consultarUm } from "@/lib/db";
import { formatarDataHora } from "@/lib/regras/horario";
import { exigirDono } from "@/lib/sessao";
import { transcricaoConfigurada } from "@/lib/whatsapp/transcrever";
import { iaConfigurada } from "@/lib/whatsapp/vendedor";
import { enviarSimulacao, recomecarSimulacao } from "./acoes";
import { NUMERO_SIMULACAO } from "./numero";

export const metadata = { title: "Simular cliente" };
// a IA pode levar uns segundos para responder
export const maxDuration = 120;

type Mensagem = { id: string; direcao: string; autor: string; tipo: string; texto: string | null; criado_em: string; erro: string | null };

export default async function Simular() {
  await exigirDono();
  const c = await consultarUm<{ id: string; etapa: string; loja: string | null; cidade: string | null; observacoes: string | null; origem: string }>(
    `select id, etapa, loja, cidade, observacoes, origem from whatsapp_contatos where whatsapp = $1`,
    [NUMERO_SIMULACAO],
  );
  const mensagens = c
    ? await consultar<Mensagem>(`select id, direcao, autor, tipo, texto, criado_em, erro from whatsapp_mensagens where contato_id = $1 order by criado_em`, [c.id])
    : [];
  const degustacoes = c ? await consultar<{ data: string; periodo: string; cidade: string }>(`select data, periodo, cidade from degustacoes where contato_id = $1`, [c.id]) : [];

  return (
    <Pagina titulo="🧪 Simular cliente" voltar="/whatsapp/config">
      <div className="mb-3">
        <Aviso tipo="info">
          Você faz o papel do cliente e o robô responde com a mesma IA, regras e catálogo do WhatsApp. Nada é enviado pela Meta. Pedido de degustação
          entra de verdade na lista (é apagado ao recomeçar) e, se o robô chamar a equipe, o celular apita.
        </Aviso>
      </div>
      {!iaConfigurada() && (
        <div className="mb-3">
          <Aviso tipo="erro">Falta a ANTHROPIC_API_KEY na Vercel.</Aviso>
        </div>
      )}
      {c && (
        <Cartao className="mb-3 text-sm text-white/70">
          Etapa: <b>{c.etapa}</b>
          {c.loja && ` · ${c.loja}`}
          {c.cidade && ` · ${c.cidade}`}
          {degustacoes.map((d, i) => (
            <span key={i}> · 🍨 degustação {d.data} ({d.periodo}) {d.cidade}</span>
          ))}
          {c.observacoes && <div className="mt-1 whitespace-pre-line">📝 {c.observacoes}</div>}
        </Cartao>
      )}

      <div className="mb-3 space-y-2">
        {mensagens.map((m) => {
          const saida = m.direcao === "saida";
          return (
            <div key={m.id} className={`flex ${saida ? "justify-end" : "justify-start"}`}>
              <div className={`max-w-[85%] rounded-2xl px-3 py-2 text-[15px] ${saida ? (m.autor === "equipe" ? "bg-violet-600/40" : "bg-emerald-700/40") : "bg-white/[0.07]"}`}>
                <div className="mb-0.5 text-[11px] font-semibold text-white/50">{saida ? (m.autor === "equipe" ? "Aviso" : "🤖 Robô") : "Cliente (você)"}</div>
                {m.texto && <div className="whitespace-pre-wrap break-words">{m.texto}</div>}
                {m.erro && <div className="text-xs text-red-300">⚠️ {m.erro}</div>}
                <div className="mt-0.5 text-right text-[11px] text-white/40">{formatarDataHora(m.criado_em)}</div>
              </div>
            </div>
          );
        })}
      </div>

      <Cartao>
        <form action={enviarSimulacao} className="space-y-2">
          {!c && (
            <label className="block text-sm text-white/70">
              Como esse cliente chegou
              <select name="origem" defaultValue="anuncio" className={classeCampo}>
                <option value="anuncio">Anúncio (clicou para conversar)</option>
                <option value="formulario">Formulário de lojistas do site</option>
                <option value="whatsapp">Chamou direto no WhatsApp</option>
              </select>
            </label>
          )}
          <textarea name="texto" rows={2} placeholder="Escreva como se fosse o cliente…" className={classeCampo} />
          <label className="block text-sm text-white/60">
            🎤 Ou mande um áudio {transcricaoConfigurada() ? "" : "(falta a TRANSCRICAO_CHAVE)"}
            <input type="file" name="audio" accept="audio/*" capture="user" className="mt-1 block w-full text-sm" />
          </label>
          <Botao grande className="w-full">
            Enviar como cliente
          </Botao>
        </form>
        {c && (
          <form action={recomecarSimulacao} className="mt-2">
            <Botao estilo="secundario" className="w-full">
              Recomeçar com outro cliente
            </Botao>
          </form>
        )}
      </Cartao>
    </Pagina>
  );
}
