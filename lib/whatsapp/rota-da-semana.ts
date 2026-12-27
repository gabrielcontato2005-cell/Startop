import "server-only";
import { consultar } from "@/lib/db";
import { hojeSP } from "@/lib/regras/horario";
import { naRotaDaSemana, ROTA_DA_SEMANA, rotaDaSemanaAberta } from "@/lib/regras/rota-semanal";
import { primeiroNome } from "@/lib/regras/whatsapp";
import { criarModelo, enviarModelo, enviarTexto, MODELO_NAO_EXISTE, statusDoModelo, whatsappConfigurado } from "./api";

// Aviso da rota desta semana para quem é da região e já falou com a gente (ou recebeu a 1ª mensagem). Quem dispara é o dono, na tela.

export type ContatoDaRota = {
  id: string;
  nome: string | null;
  whatsapp: string;
  wa_id: string | null;
  cidade: string | null;
  /** escreveu nas últimas 24 h: a Meta deixa mandar texto; fora disso só com modelo aprovado */
  na_janela: boolean;
  avisado: boolean;
};

/** Um id fixo por contato e rota: a mesma pessoa nunca recebe duas vezes, mesmo com dois cliques. */
const ID_DO_AVISO = `md5($1 || ':' || w.id::text)::uuid`;

export async function contatosDaRota(): Promise<ContatoDaRota[]> {
  const todos = await consultar<ContatoDaRota>(
    `select w.id, coalesce(nullif(trim(w.nome), ''), w.nome_perfil) as nome, w.whatsapp, w.wa_id, coalesce(nullif(trim(w.cidade), ''), l.cidade) as cidade,
            coalesce(w.ultima_entrada_em > now() - interval '23 hours 50 minutes', false) as na_janela,
            exists (select 1 from whatsapp_mensagens m where m.id = ${ID_DO_AVISO} and m.status is distinct from 'failed')
              -- a equipe ou o robô já contou da rota na conversa
              or exists (select 1 from whatsapp_mensagens m where m.contato_id = w.id and m.direcao = 'saida' and m.status is distinct from 'failed'
                          and m.criado_em > now() - interval '7 days' and m.texto ~* 'montando (uma )?(nova )?rota') as avisado
       from whatsapp_contatos w left join leads_atacado l on l.id = w.lead_atacado_id
      where w.etapa not in ('fechou', 'perdido', 'nao_incomodar') and w.robo_ativo and not w.reclamacao_aberta
        -- já pediu: não precisa do convite
        and not exists (select 1 from pedidos p join clientes cl on cl.id = p.cliente_id
                         where p.status <> 'cancelado' and regexp_replace(cl.whatsapp, '\\D', '', 'g') in (w.whatsapp, substr(w.whatsapp, 3)))
      order by w.ultima_entrada_em desc nulls last`,
    [ROTA_DA_SEMANA.modelo],
  );
  return todos.filter((c) => naRotaDaSemana({ cidade: c.cidade }));
}

/** Status do modelo na Meta; na primeira vez, cadastra para análise. */
async function modeloDaRota(idioma: string): Promise<string> {
  const status = await statusDoModelo(ROTA_DA_SEMANA.modelo);
  return status === MODELO_NAO_EXISTE ? criarModelo(ROTA_DA_SEMANA.modelo, idioma, ROTA_DA_SEMANA.corpo) : status;
}

export async function avisarDaRota(idioma: string) {
  const resumo = { enviados: 0, aguardando: 0, modelo: "", erros: [] as string[], parou: false };
  if (!whatsappConfigurado() || !rotaDaSemanaAberta(hojeSP())) return resumo;
  const contatos = (await contatosDaRota()).filter((c) => !c.avisado);
  if (contatos.some((c) => !c.na_janela)) {
    try {
      resumo.modelo = await modeloDaRota(idioma);
    } catch (e) {
      resumo.erros.push((e as Error).message.slice(0, 200));
    }
  }
  for (const c of contatos.sort((a, b) => Number(b.na_janela) - Number(a.na_janela))) {
    if (!c.na_janela && resumo.modelo !== "APPROVED") {
      resumo.aguardando++;
      continue;
    }
    const nome = primeiroNome(c.nome);
    // grava antes de enviar; só repete quem falhou
    const [m] = await consultar<{ id: string }>(
      `insert into whatsapp_mensagens (id, contato_id, direcao, autor, tipo, texto, status, respondida)
       select ${ID_DO_AVISO}, w.id, 'saida', 'followup', $3, $4, 'enviando', true from whatsapp_contatos w where w.id = $2
       on conflict (id) do update set status = 'enviando', erro = null, wa_id = null, tipo = excluded.tipo, criado_em = now() where whatsapp_mensagens.status = 'failed'
       returning id`,
      [ROTA_DA_SEMANA.modelo, c.id, c.na_janela ? "text" : "template", ROTA_DA_SEMANA.corpo.replace("{{1}}", nome)],
    );
    if (!m) continue;
    const para = c.wa_id || c.whatsapp;
    try {
      const waId = c.na_janela
        ? await enviarTexto(para, ROTA_DA_SEMANA.corpo.replace("{{1}}", nome))
        : await enviarModelo(para, ROTA_DA_SEMANA.modelo, idioma, [nome]);
      await consultar(`update whatsapp_mensagens set wa_id = $2, status = 'sent' where id = $1`, [m.id, waId]);
      await consultar(`update whatsapp_contatos set ultima_saida_em = now() where id = $1`, [c.id]);
      resumo.enviados++;
    } catch (e) {
      const erro = (e as Error).message;
      await consultar(`update whatsapp_mensagens set status = 'failed', erro = $2 where id = $1`, [m.id, erro]);
      resumo.erros.push(`${c.nome ?? c.whatsapp}: ${erro}`.slice(0, 200));
      if (resumo.enviados === 0 && resumo.erros.length >= 2) {
        resumo.parou = true;
        break;
      }
    }
  }
  return resumo;
}
