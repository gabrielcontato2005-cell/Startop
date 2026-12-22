import "server-only";
import { consultar } from "@/lib/db";
import { decidirFollowup, primeiroNome } from "@/lib/regras/whatsapp";
import { normalizarWhatsapp } from "@/lib/regras/telefone";
import { enviarModelo, whatsappConfigurado } from "./api";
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
};

const MAX_IA_POR_RODADA = 15;

export async function rodarFollowup(agora = new Date()) {
  const cfg = await lerConfigWhatsapp();
  const resumo = { formulario: 0, modelos: 0, ia: 0, erros: [] as string[] };
  if (!cfg.followup_ligado || !whatsappConfigurado()) return { ...resumo, pulou: "follow-up desligado ou WhatsApp sem configurar" };

  // 1) quem preencheu o formulário /atacado nos últimos 14 dias e nunca conversou: primeiro contato
  const doFormulario = await consultar<{ id: string; nome: string; whatsapp: string; cidade: string | null }>(
    `select distinct on (l.whatsapp) l.id, l.nome, l.whatsapp, l.cidade from leads_atacado l
      where l.criado_em > now() - interval '14 days' and l.status not in ('fechado', 'perdido')
        and not exists (select 1 from whatsapp_contatos w where w.whatsapp = l.whatsapp)
      order by l.whatsapp, l.criado_em desc limit 50`,
  );
  for (const l of doFormulario) {
    const numero = normalizarWhatsapp(l.whatsapp);
    if (!numero || !cfg.modelo_formulario) continue;
    try {
      const waId = await enviarModelo(numero, cfg.modelo_formulario, cfg.modelo_idioma, [primeiroNome(l.nome)]);
      const [w] = await consultar<{ id: string }>(
        `insert into whatsapp_contatos (whatsapp, wa_id, nome, cidade, origem, lead_atacado_id, etapa, ultima_saida_em, followups_enviados, ultimo_followup_em)
         values ($1, $1, $2, $3, 'formulario', $4, 'novo', now(), 1, now()) on conflict (whatsapp) do nothing returning id`,
        [numero, l.nome, l.cidade, l.id],
      );
      if (w) {
        await consultar(
          `insert into whatsapp_mensagens (contato_id, direcao, autor, tipo, texto, wa_id, status, respondida) values ($1, 'saida', 'followup', 'template', $2, $3, 'sent', true)`,
          [w.id, `[mensagem automática de boas-vindas (modelo ${cfg.modelo_formulario}) para quem preencheu o formulário de lojistas]`, waId],
        );
      }
      await consultar(`update leads_atacado set status = 'em_contato' where id = $1 and status = 'novo'`, [l.id]);
      resumo.formulario++;
    } catch (e) {
      resumo.erros.push(`${l.whatsapp}: ${(e as Error).message}`);
    }
  }

  // 2) quem já conversou e sumiu
  const candidatos = await consultar<Candidato>(
    `select id, whatsapp, wa_id, nome, nome_perfil, loja, cidade, etapa, origem, observacoes, followups_enviados, lead_atacado_id,
            robo_ativo, robo_pausado_ate, ultima_entrada_em, ultima_saida_em, ultimo_followup_em
       from whatsapp_contatos
      where etapa not in ('fechou', 'perdido', 'nao_incomodar') and robo_ativo and not reclamacao_aberta and followups_enviados < $1
        and greatest(ultima_entrada_em, ultima_saida_em) < now() - interval '20 hours'
        -- já pediu depois da conversa: não é quem sumiu (pedido do catálogo ou da equipe)
        and not exists (select 1 from pedidos p join clientes cl on cl.id = p.cliente_id
                         where cl.whatsapp = whatsapp_contatos.whatsapp and p.status <> 'cancelado'
                           and p.criado_em > coalesce(whatsapp_contatos.ultima_entrada_em, whatsapp_contatos.criado_em) - interval '1 day')
      order by greatest(ultima_entrada_em, ultima_saida_em) desc limit 300`,
    [cfg.followup_max],
  );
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
      },
      cfg,
      agora,
    );
    if (!decisao) continue;
    const para = c.wa_id || c.whatsapp;
    try {
      if (decisao.tipo === "livre") {
        if (!cfg.robo_ligado || !iaConfigurada() || usosIa >= MAX_IA_POR_RODADA) continue;
        usosIa++;
        const { texto } = await responder(c, await lerHistorico(c.id), cfg, {
          tarefa: `O cliente parou de responder. Escreva 1 mensagem curta de follow-up (este é o contato nº ${c.followups_enviados + 1}) que retome o assunto exato da conversa, traga um motivo novo para responder (benefício, pergunta fácil ou oferta de ajuda para montar o pedido) e termine com uma pergunta simples. Não repita mensagens anteriores e não pressione.`,
        });
        if (!texto) continue;
        await enviarESalvar(c.id, para, texto, "followup");
        resumo.ia++;
      } else {
        const waId = await enviarModelo(para, decisao.modelo, cfg.modelo_idioma, [primeiroNome(c.nome || c.nome_perfil)]);
        await consultar(
          `insert into whatsapp_mensagens (contato_id, direcao, autor, tipo, texto, wa_id, status, respondida) values ($1, 'saida', 'followup', 'template', $2, $3, 'sent', true)`,
          [c.id, `[mensagem automática de retomada da conversa (modelo ${decisao.modelo})]`, waId],
        );
        resumo.modelos++;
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
