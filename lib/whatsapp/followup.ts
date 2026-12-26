import "server-only";
import { consultar } from "@/lib/db";
import { ENCERRAMENTO, decidirFollowup, primeiroNome } from "@/lib/regras/whatsapp";
import { normalizarWhatsapp } from "@/lib/regras/telefone";
import { MODELO_NAO_EXISTE, criarModelo, enviarModelo, statusDoModelo, whatsappConfigurado } from "./api";
import { enviarESalvar, lerConfigWhatsapp, lerHistorico } from "./processar";
import { iaConfigurada, responder, type Contato } from "./vendedor";

// Follow-up diário (roda pelo cron da Vercel). A maioria fecha no 3º contato: quem parou de responder
// recebe 1 mensagem por dia até o limite da tela do WhatsApp, e para na hora se pedir ou se fechar.

type Candidato = Contato & {
  wa_id: string | null;
  robo_ativo: boolean;
  robo_pausado_ate: Date | null;
  ultima_entrada_em: Date | null;
  ultima_saida_em: Date | null;
  ultimo_followup_em: Date | null;
  encerramento_enviado: boolean;
};

const MAX_IA_POR_RODADA = 15;

/** SQL (alias l = leads_atacado): a pessoa já mandou a mensagem pronta do formulário, mesmo de outro número. */
export const JA_ESCREVEU_DE_OUTRO_NUMERO = `exists (select 1 from whatsapp_mensagens m
    where m.direcao = 'entrada' and m.criado_em > l.criado_em - interval '1 day' and m.texto ilike 'Oi! Sou %'
      and split_part(split_part(split_part(substr(m.texto, 9), '.', 1), ',', 1), ' (', 1) ilike trim(l.nome))`;

/** O modelo de encerramento está liberado? Na primeira vez, cadastra na Meta; enquanto não aprova, seguem os outros modelos. */
async function encerramentoPronto(idioma: string, erros: string[]): Promise<boolean> {
  try {
    let status = await statusDoModelo(ENCERRAMENTO.modelo);
    if (status === MODELO_NAO_EXISTE) status = await criarModelo(ENCERRAMENTO.modelo, idioma, ENCERRAMENTO.corpo);
    return status === "APPROVED";
  } catch (e) {
    console.error("whatsapp encerramento", e);
    erros.push((e as Error).message);
    return false;
  }
}

export async function rodarFollowup(agora = new Date()) {
  const cfg = await lerConfigWhatsapp();
  const resumo = { formulario: 0, modelos: 0, encerramentos: 0, ia: 0, erros: [] as string[] };
  if (!cfg.followup_ligado || !whatsappConfigurado()) return { ...resumo, pulou: "follow-up desligado ou WhatsApp sem configurar" };

  // 1) quem preencheu o formulário e nunca conversou: primeira mensagem (quentes primeiro)
  const primeira = await enviarPrimeiraMensagem(cfg, { limite: 50 });
  resumo.formulario = primeira.enviados;
  resumo.erros.push(...primeira.erros);

  // 2) quem já conversou e sumiu
  const candidatos = await consultar<Candidato>(
    `select id, whatsapp, wa_id, nome, nome_perfil, loja, cidade, etapa, origem, observacoes, followups_enviados, lead_atacado_id,
            robo_ativo, robo_pausado_ate, ultima_entrada_em, ultima_saida_em, ultimo_followup_em,
            exists (select 1 from whatsapp_mensagens m where m.contato_id = whatsapp_contatos.id and m.autor = 'followup'
                     and position($2 in m.texto) > 0 and m.criado_em > coalesce(ultima_entrada_em, '-infinity')) as encerramento_enviado
       from whatsapp_contatos
      where etapa not in ('fechou', 'perdido', 'nao_incomodar') and robo_ativo and not reclamacao_aberta and followups_enviados < $1
        and greatest(ultima_entrada_em, ultima_saida_em) < now() - interval '20 hours'
        -- já comprou: não é quem sumiu (pedido do catálogo ou da equipe)
        and not exists (select 1 from pedidos p join clientes cl on cl.id = p.cliente_id
                         where p.status <> 'cancelado' and regexp_replace(cl.whatsapp, '\\D', '', 'g') in (whatsapp_contatos.whatsapp, substr(whatsapp_contatos.whatsapp, 3)))
        -- lead morno ou frio do formulário que nunca respondeu: só recebeu a 1ª mensagem, não entra no envio diário
        and not (ultima_entrada_em is null and exists (select 1 from leads_atacado l where l.id = whatsapp_contatos.lead_atacado_id and l.temperatura <> 'quente'))
      order by greatest(ultima_entrada_em, ultima_saida_em) desc limit 300`,
    [cfg.followup_max, ENCERRAMENTO.marca],
  );
  const cfgFollowup = { ...cfg, encerramento_pronto: await encerramentoPronto(cfg.modelo_idioma, resumo.erros) };
  const dt = (v: Date | string | null) => (v ? new Date(v) : null);
  let usosIa = 0;
  for (const c of candidatos) {
    const decisao = decidirFollowup(
      {
        etapa: c.etapa,
        robo_ativo: c.robo_ativo,
        robo_pausado_ate: dt(c.robo_pausado_ate),
        ultima_entrada_em: dt(c.ultima_entrada_em),
        ultima_saida_em: dt(c.ultima_saida_em),
        followups_enviados: c.followups_enviados,
        ultimo_followup_em: dt(c.ultimo_followup_em),
        encerramento_enviado: c.encerramento_enviado,
      },
      cfgFollowup,
      agora,
    );
    if (!decisao) continue;
    const para = c.wa_id || c.whatsapp;
    try {
      if (decisao.tipo === "livre") {
        if (!cfg.robo_ligado || !iaConfigurada() || usosIa >= MAX_IA_POR_RODADA) continue;
        usosIa++;
        const { texto } = await responder(c, await lerHistorico(c.id), cfg, {
          tarefa: `O cliente parou de responder. Escreva 1 mensagem curta de follow-up (este é o contato nº ${c.followups_enviados + 1}) que retome o assunto exato da conversa, traga um motivo novo para responder (benefício, pergunta fácil ou oferta de ajuda para montar o pedido) e termine com uma pergunta simples. Se ele já contou uma dor, parta do que ela faz ele perder hoje, sem exagero e sem inventar. Se ainda não contou o que mais atrapalha no negócio, pergunte isso em vez de falar de preço. Não repita mensagens anteriores e não pressione.`,
        });
        if (!texto) continue;
        await enviarESalvar(c.id, para, texto, "followup");
        resumo.ia++;
      } else {
        const nome = primeiroNome(c.nome || c.nome_perfil);
        const encerra = decisao.modelo === ENCERRAMENTO.modelo;
        const waId = await enviarModelo(para, decisao.modelo, cfg.modelo_idioma, [nome]);
        await consultar(
          `insert into whatsapp_mensagens (contato_id, direcao, autor, tipo, texto, wa_id, status, respondida) values ($1, 'saida', 'followup', 'template', $2, $3, 'sent', true)`,
          // o encerramento fica com o texto real: o robô precisa dele para entender um "sim" ou "não" do cliente
          [c.id, encerra ? ENCERRAMENTO.corpo.replace("{{1}}", nome) : `[mensagem automática de retomada da conversa (modelo ${decisao.modelo})]`, waId],
        );
        if (encerra) resumo.encerramentos++;
        else resumo.modelos++;
      }
      await consultar(
        `update whatsapp_contatos set followups_enviados = followups_enviados + 1, ultimo_followup_em = now(), ultima_saida_em = now() where id = $1`,
        [c.id],
      );
    } catch (e) {
      resumo.erros.push(`${c.whatsapp}: ${(e as Error).message}`);
    }
  }
  return resumo;
}

export type LeadSemConversa = { id: string; nome: string; whatsapp: string; cidade: string | null; temperatura: string | null };

/** Quem preencheu o formulário /atacado nos últimos 14 dias, nunca conversou e não comprou. Quentes primeiro. */
export async function leadsSemConversa(temperaturas?: string[], limite = 200): Promise<LeadSemConversa[]> {
  return consultar<LeadSemConversa>(
    // quentes primeiro, depois mornos e frios (pedido do dono, 24/12: "vamos priorizar os quentes")
    `select id, nome, whatsapp, cidade, temperatura from (
     select distinct on (l.whatsapp) l.id, l.nome, l.whatsapp, l.cidade, l.temperatura, l.criado_em from leads_atacado l
      where l.criado_em > now() - interval '14 days' and l.status not in ('fechado', 'perdido') and l.nome !~* 'teste'
        and not exists (select 1 from whatsapp_contatos w where w.whatsapp = l.whatsapp)
        -- já conversou de OUTRO número: a mensagem pronta do formulário traz "Oi! Sou <nome>." (caso Ricardo, 24/12)
        and not ${JA_ESCREVEU_DE_OUTRO_NUMERO}
        -- quem já comprou não recebe (decisão do dono, 24/12: "dispare para todos que não compraram")
        and not exists (select 1 from pedidos p join clientes cl on cl.id = p.cliente_id
                         where p.status <> 'cancelado' and regexp_replace(cl.whatsapp, '\\D', '', 'g') in (l.whatsapp, substr(l.whatsapp, 3)))
      order by l.whatsapp, l.criado_em desc) x
      where $1::text[] is null or x.temperatura = any($1::text[])
      order by case x.temperatura when 'quente' then 0 when 'morno' then 1 else 2 end, x.criado_em desc limit $2`,
    [temperaturas?.length ? temperaturas : null, limite],
  );
}

/** Manda o modelo de boas-vindas (modelo_formulario) uma vez por número. Para se as 2 primeiras falharem. */
export async function enviarPrimeiraMensagem(
  cfg: Awaited<ReturnType<typeof lerConfigWhatsapp>>,
  { temperaturas, limite }: { temperaturas?: string[]; limite: number },
) {
  const resumo = { enviados: 0, erros: [] as string[], parou: false };
  if (!cfg.modelo_formulario || !whatsappConfigurado()) return resumo;
  for (const l of await leadsSemConversa(temperaturas, limite)) {
    const numero = normalizarWhatsapp(l.whatsapp);
    if (!numero) continue;
    // reserva o número antes de enviar: nunca manda 2 vezes para a mesma pessoa
    const [w] = await consultar<{ id: string }>(
      `insert into whatsapp_contatos (whatsapp, wa_id, nome, cidade, origem, lead_atacado_id, etapa, ultima_saida_em, followups_enviados, ultimo_followup_em)
       values ($1, $1, $2, $3, 'formulario', $4, 'novo', now(), 1, now()) on conflict (whatsapp) do nothing returning id`,
      [numero, l.nome, l.cidade, l.id],
    );
    if (!w) continue;
    try {
      const waId = await enviarModelo(numero, cfg.modelo_formulario, cfg.modelo_idioma, [primeiroNome(l.nome)]);
      await consultar(
        `insert into whatsapp_mensagens (contato_id, direcao, autor, tipo, texto, wa_id, status, respondida) values ($1, 'saida', 'followup', 'template', $2, $3, 'sent', true)`,
        [w.id, `[mensagem automática de boas-vindas (modelo ${cfg.modelo_formulario}) para quem preencheu o formulário de lojistas]`, waId],
      );
      await consultar(`update leads_atacado set status = 'em_contato' where id = $1 and status = 'novo'`, [l.id]);
      resumo.enviados++;
    } catch (e) {
      await consultar(`delete from whatsapp_contatos where id = $1`, [w.id]);
      resumo.erros.push(`${l.whatsapp}: ${(e as Error).message}`.slice(0, 200));
      if (resumo.enviados === 0 && resumo.erros.length >= 2) {
        resumo.parou = true;
        break;
      }
    }
  }
  return resumo;
}
