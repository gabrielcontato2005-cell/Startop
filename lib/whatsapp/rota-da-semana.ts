import "server-only";
import { consultar } from "@/lib/db";
import { hojeSP } from "@/lib/regras/horario";
import { ROTAS_AVISADAS, rotasAbertas, type RotaAvisadaId } from "@/lib/regras/rota-semanal";
import { normalizarWhatsapp } from "@/lib/regras/telefone";
import { primeiroNome } from "@/lib/regras/whatsapp";
import { criarModelo, enviarModelo, enviarTexto, MODELO_NAO_EXISTE, statusDoModelo, whatsappConfigurado } from "./api";

// Aviso de uma rota que está sendo montada, para quem é da região e já falou com a gente ou já comprou. Quem dispara é o dono, na tela.

export type ContatoDaRota = {
  /** id do contato ou, em sem_conversa, do cliente */
  id: string;
  nome: string | null;
  loja: string | null;
  whatsapp: string;
  wa_id: string | null;
  cidade: string | null;
  bairro: string | null;
  /** escreveu nas últimas 24 h: a Meta deixa mandar texto; fora disso só com modelo aprovado */
  na_janela: boolean;
  avisado: boolean;
  comprou: boolean;
  /** cliente do cadastro que nunca conversou por aqui: o contato é criado no envio */
  sem_conversa: boolean;
};

/** Um id fixo por contato e rota: a mesma pessoa nunca recebe duas vezes, mesmo com dois cliques. */
const ID_DO_AVISO = `md5($1 || ':' || w.id::text)::uuid`;
const DO_CLIENTE = `regexp_replace(cl.whatsapp, '\\D', '', 'g') in (w.whatsapp, substr(w.whatsapp, 3))`;
const PEDIDO_ABERTO = `p.status in ('novo', 'confirmado', 'separado')`;

export async function contatosDaRota(id: RotaAvisadaId): Promise<ContatoDaRota[]> {
  const rota = ROTAS_AVISADAS[id];
  const conversas = await consultar<ContatoDaRota>(
    `select w.id, coalesce(nullif(trim(w.nome), ''), w.nome_perfil) as nome, w.loja, w.whatsapp, w.wa_id,
            coalesce(nullif(trim(w.cidade), ''), l.cidade, cl.cidade) as cidade, cl.bairro,
            coalesce(w.ultima_entrada_em > now() - interval '23 hours 50 minutes', false) as na_janela,
            exists (select 1 from whatsapp_mensagens m where m.id = ${ID_DO_AVISO} and m.status is distinct from 'failed')
              -- a equipe ou o robô já contou da rota na conversa
              or exists (select 1 from whatsapp_mensagens m where m.contato_id = w.id and m.direcao = 'saida' and m.status is distinct from 'failed'
                          and m.criado_em > now() - interval '7 days' and m.texto ~* 'montando (uma )?(nova )?rota') as avisado,
            ped.comprou, false as sem_conversa
       from whatsapp_contatos w left join leads_atacado l on l.id = w.lead_atacado_id
       left join lateral (select cl.cidade, cl.bairro from clientes cl where ${DO_CLIENTE} limit 1) cl on true
       cross join lateral (select count(*) > 0 as comprou, count(*) filter (where ${PEDIDO_ABERTO}) > 0 as aberto
                             from pedidos p join clientes cl on cl.id = p.cliente_id where p.status <> 'cancelado' and ${DO_CLIENTE}) ped
      where w.etapa not in ('perdido', 'nao_incomodar') and w.robo_ativo and not w.reclamacao_aberta
        -- já está com pedido aberto: não precisa do convite
        and not ped.aberto and ($2 or (w.etapa <> 'fechou' and not ped.comprou))
      order by w.ultima_entrada_em desc nulls last`,
    [rota.modelo, rota.chama_clientes],
  );
  const clientes = rota.chama_clientes
    ? await consultar<ContatoDaRota>(
        `select cl.id, cl.responsavel as nome, cl.nome_loja as loja, cl.whatsapp, null as wa_id, cl.cidade, cl.bairro,
                false as na_janela, false as avisado, true as comprou, true as sem_conversa
           from clientes cl
          where cl.ativo and not cl.loja_propria and not cl.consumidor_final and cl.whatsapp is not null
            and not exists (select 1 from whatsapp_contatos w where ${DO_CLIENTE})
            and exists (select 1 from pedidos p where p.cliente_id = cl.id and p.status <> 'cancelado')
            and not exists (select 1 from pedidos p where p.cliente_id = cl.id and ${PEDIDO_ABERTO})
          order by cl.nome_loja`,
      )
    : [];
  return [...clientes, ...conversas].filter((c) => rota.vale(c));
}

/** Status do modelo na Meta; na primeira vez, cadastra para análise. */
export async function modeloDaRota(id: RotaAvisadaId, idioma: string): Promise<string> {
  const { modelo, corpo } = ROTAS_AVISADAS[id];
  const status = await statusDoModelo(modelo);
  return status === MODELO_NAO_EXISTE ? criarModelo(modelo, idioma, corpo) : status;
}

/** Cliente que nunca conversou por aqui ganha um contato, para a resposta dele cair na conversa certa. */
async function contatoDoCliente(c: ContatoDaRota): Promise<ContatoDaRota | null> {
  const numero = normalizarWhatsapp(c.whatsapp);
  if (!numero) return null;
  const [w] = await consultar<{ id: string }>(
    `insert into whatsapp_contatos (whatsapp, nome, loja, cidade, cliente_id, origem, etapa) values ($1, $2, $3, $4, $5, 'whatsapp', 'fechou')
     on conflict (whatsapp) do update set cliente_id = excluded.cliente_id returning id`,
    [numero, c.nome, c.loja, c.cidade, c.id],
  );
  return { ...c, id: w.id, whatsapp: numero };
}

/** Envia para os escolhidos na tela que ainda não receberam. */
export async function avisarDaRota(id: RotaAvisadaId, idioma: string, escolhidos: string[]) {
  const resumo = { enviados: 0, aguardando: 0, modelo: "", erros: [] as string[], parou: false };
  if (!whatsappConfigurado() || !rotasAbertas(hojeSP()).includes(id)) return resumo;
  const { modelo, corpo } = ROTAS_AVISADAS[id];
  const contatos = (await contatosDaRota(id)).filter((c) => !c.avisado && escolhidos.includes(c.id));
  if (contatos.some((c) => !c.na_janela)) {
    try {
      resumo.modelo = await modeloDaRota(id, idioma);
    } catch (e) {
      resumo.erros.push((e as Error).message.slice(0, 200));
    }
  }
  for (const lista of contatos.sort((a, b) => Number(b.na_janela) - Number(a.na_janela))) {
    if (!lista.na_janela && resumo.modelo !== "APPROVED") {
      resumo.aguardando++;
      continue;
    }
    const c = lista.sem_conversa ? await contatoDoCliente(lista) : lista;
    if (!c) {
      resumo.erros.push(`${lista.loja ?? lista.nome}: telefone inválido no cadastro`);
      continue;
    }
    const nome = primeiroNome(c.nome);
    // grava antes de enviar; só repete quem falhou
    const [m] = await consultar<{ id: string }>(
      `insert into whatsapp_mensagens (id, contato_id, direcao, autor, tipo, texto, status, respondida)
       select ${ID_DO_AVISO}, w.id, 'saida', 'followup', $3, $4, 'enviando', true from whatsapp_contatos w where w.id = $2
       on conflict (id) do update set status = 'enviando', erro = null, wa_id = null, tipo = excluded.tipo, criado_em = now() where whatsapp_mensagens.status = 'failed'
       returning id`,
      [modelo, c.id, c.na_janela ? "text" : "template", corpo.replace("{{1}}", nome)],
    );
    if (!m) continue;
    const para = c.wa_id || c.whatsapp;
    try {
      const waId = c.na_janela
        ? await enviarTexto(para, corpo.replace("{{1}}", nome))
        : await enviarModelo(para, modelo, idioma, [nome]);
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
