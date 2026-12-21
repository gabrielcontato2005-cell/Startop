"use server";

import { consultarUm } from "./db";
import { usuarioLogado } from "./sessao";

export type EstadoLeads = { id: string | null; nome: string | null; temperatura: string | null; criadoEm: string | null; total: number };

/** Último lead do atacado: a tela "Leads ao vivo" compara a cada poucos segundos e se atualiza quando muda. */
export async function estadoLeadsAoVivo(): Promise<EstadoLeads | null> {
  const u = await usuarioLogado();
  if (!u || u.perfil !== "dono") return null;
  return consultarUm<EstadoLeads>(
    `select (select id::text from leads_atacado order by criado_em desc limit 1) as id,
            (select nome from leads_atacado order by criado_em desc limit 1) as nome,
            (select temperatura from leads_atacado order by criado_em desc limit 1) as temperatura,
            (select to_json(criado_em) #>> '{}' from leads_atacado order by criado_em desc limit 1) as "criadoEm",
            (select count(*)::int from leads_atacado) as total`,
  ).catch(() => null);
}
