import "server-only";
import { veioDeAnuncio } from "./regras/catalogo";
import type { Origem } from "./regras/lead";

type Consulta = <T = Record<string, unknown>>(sql: string, params?: unknown[]) => Promise<T[]>;

/**
 * Fecha a conta entre o lead e a venda quando o pedido é confirmado (mesmo WhatsApp):
 * o lead do formulário vira "fechado" e, se ele veio de anúncio e é a 1ª compra, a venda sem marca vira "tráfego".
 * A origem que a equipe marcou nunca é trocada.
 */
export async function ligarVendaAoLead(q: Consulta, pedidoId: string) {
  const [p] = await q<{ whatsapp: string; criado_em: string; sem_origem: boolean; primeira: boolean }>(
    `select c.whatsapp, p.criado_em, p.origem_venda is null as sem_origem,
            not exists (select 1 from pedidos o where o.cliente_id = c.id and o.id <> p.id and o.status not in ('novo', 'cancelado')) as primeira
       from pedidos p join clientes c on c.id = p.cliente_id
      where p.id = $1 and p.status not in ('novo', 'cancelado') and c.whatsapp is not null and not c.consumidor_final and not c.loja_propria`,
    [pedidoId],
  );
  if (!p) return;
  const leads = await q<Origem>(
    `select utm_source, utm_medium, utm_campaign, utm_content, fbclid from leads_atacado where whatsapp = $1 and criado_em <= $2`,
    [p.whatsapp, p.criado_em],
  );
  if (leads.length) {
    await q(
      `update leads_atacado set status = 'fechado' where whatsapp = $1 and criado_em <= $2 and status in ('novo', 'em_contato', 'degustacao')`,
      [p.whatsapp, p.criado_em],
    );
  }
  if (!p.sem_origem || !p.primeira) return;
  const [conversa] = await q(`select 1 from whatsapp_contatos where whatsapp = $1 and anuncio is not null and criado_em <= $2`, [p.whatsapp, p.criado_em]);
  if (conversa || leads.some(veioDeAnuncio)) {
    await q(`update pedidos set origem_venda = 'trafego' where id = $1 and origem_venda is null`, [pedidoId]);
  }
}
