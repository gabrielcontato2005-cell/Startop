import "server-only";
import { consultar } from "@/lib/db";
import { primeiroNome } from "@/lib/regras/whatsapp";
import { normalizarWhatsapp } from "@/lib/regras/telefone";
import { enviarModelo, whatsappConfigurado } from "./api";
import { JA_ESCREVEU_DE_OUTRO_NUMERO } from "./followup";
import { lerConfigWhatsapp } from "./processar";

// 1ª mensagem automática para quem preencheu o /atacado e não escreveu no WhatsApp.
// No navegador do Instagram o WhatsApp às vezes abre com o texto pronto e a pessoa não envia:
// sem isso o lead fica parado, porque o robô só responde. Vai uma vez por número, com o modelo aprovado
// em ⚙️ Robô ("Modelo para quem veio do formulário"), e só com o robô ligado.

/** Minutos de espera depois do formulário antes de o robô chamar. */
export const ESPERA_BOAS_VINDAS_MIN = 4;
// só leads recentes: o atraso de dias atrás vai pela campanha dos leads (quentes, mornos, frios), não por aqui
const JANELA_HORAS = 2;

export async function chamarLeadsSemMensagem(): Promise<{ enviados: number; erros: string[] }> {
  const resumo = { enviados: 0, erros: [] as string[] };
  if (!whatsappConfigurado()) return resumo;
  const cfg = await lerConfigWhatsapp();
  if (!cfg.robo_ligado || !cfg.modelo_formulario) return resumo;

  const leads = await consultar<{ id: string; nome: string; whatsapp: string; cidade: string | null }>(
    `select distinct on (l.whatsapp) l.id, l.nome, l.whatsapp, l.cidade from leads_atacado l
      where l.criado_em between now() - interval '${JANELA_HORAS} hours' and now() - interval '${ESPERA_BOAS_VINDAS_MIN} minutes'
        and l.status = 'novo' and l.nome !~* 'teste'
        and not exists (select 1 from whatsapp_contatos w where w.whatsapp = l.whatsapp)
        and not ${JA_ESCREVEU_DE_OUTRO_NUMERO}
        -- quem já comprou não recebe a mensagem de boas-vindas
        and not exists (select 1 from pedidos p join clientes c on c.id = p.cliente_id
                         where regexp_replace(c.whatsapp, '\\D', '', 'g') in (l.whatsapp, substr(l.whatsapp, 3)) and p.status <> 'cancelado')
      order by l.whatsapp, l.criado_em desc limit 20`,
  );

  for (const l of leads) {
    const numero = normalizarWhatsapp(l.whatsapp);
    if (!numero) continue;
    // reserva o contato antes de enviar: duas rodadas ao mesmo tempo não mandam duas vezes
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
        [w.id, `[mensagem automática de boas-vindas (modelo ${cfg.modelo_formulario}) para quem preencheu o formulário e não escreveu]`, waId],
      );
      await consultar(`update leads_atacado set status = 'em_contato' where whatsapp = $1 and status = 'novo'`, [l.whatsapp]);
      resumo.enviados++;
    } catch (e) {
      // não enviou: solta a reserva para tentar de novo na próxima rodada
      await consultar(`delete from whatsapp_contatos where id = $1 and not exists (select 1 from whatsapp_mensagens m where m.contato_id = $1)`, [w.id]);
      resumo.erros.push(`${l.whatsapp}: ${(e as Error).message}`);
    }
  }
  return resumo;
}
