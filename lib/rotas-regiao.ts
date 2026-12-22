import "server-only";
import { consultar } from "./db";
import { motivoSemEntrega } from "./regras/funcionamento";
import { hojeSP, somarDias } from "./regras/horario";
import { regiaoDoEndereco, type RegiaoId } from "./regras/regioes";

export type ProximaRota = { data: string; paradas: number; caixas: number };

/**
 * Próximos dias que já têm entrega confirmada na região: onde dá para encaixar um pedido pequeno.
 * Não é promessa de data: quem fecha o dia com o cliente é a equipe.
 */
export async function proximasRotas(regiao: RegiaoId, dias = 14): Promise<ProximaRota[]> {
  const hoje = hojeSP();
  const pedidos = await consultar<{ data: string; caixas: number; cidade: string | null; bairro: string | null; lat: number | null; lng: number | null }>(
    `select p.data_agendada as data, p.total_caixas as caixas, c.cidade, c.bairro, c.lat::float8 as lat, c.lng::float8 as lng
       from pedidos p join clientes c on c.id = p.cliente_id
      where p.tipo = 'entrega' and p.status in ('confirmado', 'separado') and p.data_agendada > $1 and p.data_agendada <= $2
      order by p.data_agendada`,
    [hoje, somarDias(hoje, dias)],
  );
  const porDia = new Map<string, ProximaRota>();
  for (const p of pedidos) {
    if (motivoSemEntrega(p.data)) continue;
    if (regiaoDoEndereco(p, p.lat != null && p.lng != null ? { lat: p.lat, lng: p.lng } : null) !== regiao) continue;
    const dia = porDia.get(p.data) ?? { data: p.data, paradas: 0, caixas: 0 };
    dia.paradas++;
    dia.caixas += p.caixas;
    porDia.set(p.data, dia);
  }
  return [...porDia.values()];
}
