"use server";

import { z } from "zod";
import { consultar, consultarUm } from "./db";
import { avisarEquipe, chavesPush } from "./push";
import { usuarioLogado } from "./sessao";

export type EstadoAvisos = { ultimoNumero: number; ultimaAlteracao: string | null; novos: number; loja: string | null; id: string | null };

/** Último pedido do catálogo e última alteração feita pelo cliente: a tela compara e toca o aviso quando muda. */
export async function estadoAvisos(): Promise<EstadoAvisos | null> {
  const u = await usuarioLogado();
  if (!u || u.perfil === "entregador") return null;
  const r = await consultarUm<EstadoAvisos>(
    `select coalesce(max(p.numero), 0)::int as "ultimoNumero",
            max(p.alterado_pelo_cliente_em)::text as "ultimaAlteracao",
            count(*) filter (where p.status = 'novo')::int as novos,
            (select c.nome_loja from pedidos x join clientes c on c.id = x.cliente_id where x.canal = 'catalogo'
              order by greatest(x.criado_em, coalesce(x.alterado_pelo_cliente_em, x.criado_em)) desc limit 1) as loja,
            (select x.id::text from pedidos x where x.canal = 'catalogo'
              order by greatest(x.criado_em, coalesce(x.alterado_pelo_cliente_em, x.criado_em)) desc limit 1) as id
       from pedidos p where p.canal = 'catalogo'`,
  );
  return r;
}

/** Chave pública para o celular se inscrever nas notificações (null se o push não está configurado). */
export async function chavePublicaPush(): Promise<string | null> {
  const u = await usuarioLogado();
  if (!u || u.perfil === "entregador") return null;
  return (await chavesPush())?.publica ?? null;
}

const Inscricao = z.object({
  endpoint: z.url().max(1000),
  keys: z.object({ p256dh: z.string().max(200), auth: z.string().max(100) }),
});

/** Guarda a inscrição deste aparelho: a partir daí, pedido novo apita mesmo com o celular bloqueado. */
export async function salvarInscricaoPush(inscricao: unknown, aparelho: string): Promise<boolean> {
  const u = await usuarioLogado();
  if (!u || u.perfil === "entregador") return false;
  const v = Inscricao.safeParse(inscricao);
  if (!v.success) return false;
  await consultar(
    `insert into push_inscricoes (usuario_id, endpoint, p256dh, auth, aparelho) values ($1, $2, $3, $4, $5)
     on conflict (endpoint) do update set usuario_id = excluded.usuario_id, p256dh = excluded.p256dh, auth = excluded.auth, aparelho = excluded.aparelho`,
    [u.id, v.data.endpoint, v.data.keys.p256dh, v.data.keys.auth, aparelho.slice(0, 120)],
  );
  return true;
}

export async function removerInscricaoPush(endpoint: string): Promise<void> {
  const u = await usuarioLogado();
  if (!u) return;
  await consultar(`delete from push_inscricoes where endpoint = $1 and usuario_id = $2`, [endpoint, u.id]);
}

/** Botão "testar": manda uma notificação de teste para os aparelhos da equipe. */
export async function testarPush(): Promise<void> {
  const u = await usuarioLogado();
  if (!u || u.perfil === "entregador") return;
  await avisarEquipe("🛎️ Teste de aviso", `Assim vai apitar quando chegar pedido do catálogo (${u.nome}).`, "/pedidos?filtro=novos");
}
