import "server-only";
import { consultar, consultarUm } from "./db";
import { avisarEquipe } from "./push";
import { motivoSemEntrega } from "./regras/funcionamento";
import { formatarData, hojeSP, somarDias } from "./regras/horario";
import { MINIMOS_DE_ROTA } from "./regras/rota-semanal";
import { nomeRegiao, ORDEM_REGIOES, regiaoDoEndereco, type RegiaoId, type RegiaoRota } from "./regras/regioes";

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

export type RotaMontada = { data: string; regiao: RegiaoRota; paradas: number; caixas: number; total: number; aConfirmar: number; bairros: string[] };

/**
 * Rotas montadas com os pedidos de entrega que já entraram: cada pedido cai sozinho no dia e na região dele.
 * Conta também os que falta confirmar (aConfirmar), para a equipe ver a rota enchendo.
 */
export async function rotasMontadas(de: string, ate: string): Promise<RotaMontada[]> {
  const pedidos = await consultar<{ data: string; status: string; caixas: number; total: number; cidade: string | null; bairro: string | null; lat: number | null; lng: number | null }>(
    `select p.data_agendada as data, p.status, p.total_caixas as caixas, p.total_centavos as total, c.cidade, c.bairro, c.lat::float8 as lat, c.lng::float8 as lng
       from pedidos p join clientes c on c.id = p.cliente_id
      where p.tipo = 'entrega' and p.status not in ('cancelado', 'entregue') and p.data_agendada between $1 and $2
      order by p.data_agendada, p.numero`,
    [de, ate],
  );
  const rotas = new Map<string, RotaMontada>();
  for (const p of pedidos) {
    const regiao = regiaoDoEndereco(p, p.lat != null && p.lng != null ? { lat: p.lat, lng: p.lng } : null) ?? "outras";
    const chave = `${p.data}|${regiao}`;
    const r = rotas.get(chave) ?? { data: p.data, regiao, paradas: 0, caixas: 0, total: 0, aConfirmar: 0, bairros: [] };
    r.paradas++;
    r.caixas += p.caixas;
    r.total += p.total;
    if (p.status === "novo") r.aConfirmar++;
    if (p.bairro && !r.bairros.includes(p.bairro)) r.bairros.push(p.bairro);
    rotas.set(chave, r);
  }
  return [...rotas.values()].sort((a, b) => a.data.localeCompare(b.data) || ORDEM_REGIOES.indexOf(a.regiao) - ORDEM_REGIOES.indexOf(b.regiao));
}

const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;

/** "Angra dos Reis: 3 paradas, 45 caixas (1 a confirmar)" */
export function resumoDaRota(r: RotaMontada): string {
  return `${nomeRegiao(r.regiao)}: ${plural(r.paradas, "parada", "paradas")}, ${plural(r.caixas, "caixa", "caixas")}${r.aConfirmar ? ` (${r.aConfirmar} a confirmar)` : ""}`;
}

export type RotaJuntando = { regioes: RegiaoId[]; lugar: string; minimo: number; caixas: number; pedidos: number };

/**
 * Quanto já juntou para cada rota que depende de quantidade. Conta a entrega ainda não confirmada ("novo", com qualquer dia, porque o
 * dia é provisório) e a confirmada de hoje em diante. Confirmada com dia passado fica fora: ou já foi entregue e falta a baixa, ou
 * precisa de dia novo.
 */
export async function rotasJuntando(): Promise<RotaJuntando[]> {
  const pedidos = await consultar<{ caixas: number; cidade: string | null; bairro: string | null; lat: number | null; lng: number | null }>(
    `select p.total_caixas as caixas, c.cidade, c.bairro, c.lat::float8 as lat, c.lng::float8 as lng
       from pedidos p join clientes c on c.id = p.cliente_id
      where p.tipo = 'entrega' and (p.status = 'novo' or (p.status in ('confirmado', 'separado') and p.data_agendada >= $1))`,
    [hojeSP()],
  );
  const comRegiao = pedidos.map((p) => ({ caixas: p.caixas, regiao: regiaoDoEndereco(p, p.lat != null && p.lng != null ? { lat: p.lat, lng: p.lng } : null) }));
  return MINIMOS_DE_ROTA.map((m) => {
    const dela = comRegiao.filter((p) => p.regiao && m.regioes.includes(p.regiao));
    return { regioes: m.regioes, lugar: m.lugar, minimo: m.caixas, pedidos: dela.length, caixas: dela.reduce((s, p) => s + p.caixas, 0) };
  });
}

/** Rota em formação do endereço; null = região sem quantidade mínima definida. */
export async function rotaJuntandoDe(e: { cidade?: string | null; bairro?: string | null }): Promise<RotaJuntando | null> {
  const regiao = regiaoDoEndereco(e);
  if (!regiao || !MINIMOS_DE_ROTA.some((m) => m.regioes.includes(regiao))) return null;
  return (await rotasJuntando()).find((r) => r.regioes.includes(regiao)) ?? null;
}

/** "Rota de Angra e Paraty: 37 de 100 caixas, faltam 63" */
export function resumoJuntando(r: RotaJuntando): string {
  const falta = r.minimo - r.caixas;
  return `Rota de ${r.lugar}: ${r.caixas} de ${r.minimo} caixas, ${falta > 0 ? `${falta === 1 ? "falta" : "faltam"} ${falta}` : "já dá para marcar o dia"}`;
}

/** Em que rota o pedido entrou, para o aviso da equipe. Vazio se for retirada ou já saiu da fila. */
export async function rotaDoPedido(pedidoId: string): Promise<string> {
  const p = await consultarUm<{ data: string; cidade: string | null; bairro: string | null; lat: number | null; lng: number | null }>(
    `select p.data_agendada as data, c.cidade, c.bairro, c.lat::float8 as lat, c.lng::float8 as lng
       from pedidos p join clientes c on c.id = p.cliente_id where p.id = $1 and p.tipo = 'entrega' and p.status not in ('cancelado', 'entregue')`,
    [pedidoId],
  );
  if (!p) return "";
  const regiao = regiaoDoEndereco(p, p.lat != null && p.lng != null ? { lat: p.lat, lng: p.lng } : null) ?? "outras";
  const r = (await rotasMontadas(p.data, p.data)).find((x) => x.regiao === regiao);
  return r ? `Rota de ${formatarData(p.data).slice(0, 5)} · ${resumoDaRota(r)}` : "";
}

/** Fim da tarde: manda para a equipe a rota de amanhã já montada. */
export async function avisarRotaDeAmanha(): Promise<{ rotas: number }> {
  const amanha = somarDias(hojeSP(), 1);
  const rotas = await rotasMontadas(amanha, amanha);
  if (!rotas.length) return { rotas: 0 };
  const fechado = motivoSemEntrega(amanha);
  await avisarEquipe(
    fechado ? `⚠️ Tem entrega marcada para amanhã (${fechado})` : `🚚 Rota de amanhã (${formatarData(amanha).slice(0, 5)}) pronta`,
    rotas.map(resumoDaRota).join(" · "),
    `/rotas?data=${amanha}`,
    "rota-amanha",
  );
  return { rotas: rotas.length };
}
