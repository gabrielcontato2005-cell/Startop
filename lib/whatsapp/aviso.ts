import "server-only";
import { consultar } from "@/lib/db";
import { primeiroNome } from "@/lib/regras/whatsapp";
import { normalizarWhatsapp } from "@/lib/regras/telefone";
import { enviarModelo } from "./api";

// Aviso em massa (modelo aprovado da Meta) para quem já comprou: um envio por número, nunca repete o mesmo modelo.

export type ClienteAviso = { id: string; nome_loja: string; responsavel: string | null; whatsapp: string; ja_avisado: boolean };

const marca = (modelo: string) => `[aviso para clientes (modelo ${modelo})]`;

/** Nome que entra no {{1}}: primeiro nome do responsável, senão o nome da loja (se for curto). */
export function nomeDoAviso(c: { responsavel: string | null; nome_loja: string }): string {
  const p = primeiroNome(c.responsavel);
  if (p !== "tudo bem") return p;
  const loja = c.nome_loja.trim();
  return loja && loja.length <= 25 ? loja : "cliente";
}

/** Clientes com pedido não cancelado e WhatsApp válido, um por número. */
export async function clientesDoAviso(modelo: string): Promise<ClienteAviso[]> {
  const linhas = await consultar<Omit<ClienteAviso, "ja_avisado">>(
    `select c.id, c.nome_loja, c.responsavel, c.whatsapp from clientes c
      where c.whatsapp is not null
        and exists (select 1 from pedidos p where p.cliente_id = c.id and p.status <> 'cancelado')
      order by c.nome_loja`,
  );
  const avisados = new Set(
    (
      await consultar<{ whatsapp: string }>(
        `select distinct w.whatsapp from whatsapp_mensagens m join whatsapp_contatos w on w.id = m.contato_id where m.texto = $1`,
        [marca(modelo)],
      )
    ).map((r) => r.whatsapp),
  );
  const vistos = new Set<string>();
  const saida: ClienteAviso[] = [];
  for (const l of linhas) {
    const n = normalizarWhatsapp(l.whatsapp);
    if (!n || n === "5521900000001" || vistos.has(n)) continue; // 5521900000001 = pedido de teste
    vistos.add(n);
    saida.push({ ...l, whatsapp: n, ja_avisado: avisados.has(n) });
  }
  return saida;
}

/** Envia o modelo a quem ainda não recebeu. Devolve quantos foram e os erros. */
export async function dispararAviso(modelo: string, idioma: string) {
  const resumo = { enviados: 0, pulados: 0, erros: [] as string[] };
  for (const c of await clientesDoAviso(modelo)) {
    if (c.ja_avisado) {
      resumo.pulados++;
      continue;
    }
    try {
      const waId = await enviarModelo(c.whatsapp, modelo, idioma, [nomeDoAviso(c)]);
      const [w] = await consultar<{ id: string }>(
        `insert into whatsapp_contatos (whatsapp, wa_id, nome, loja, origem, etapa, ultima_saida_em)
         values ($1, $1, $2, $3, 'whatsapp', 'fechou', now())
         on conflict (whatsapp) do update set ultima_saida_em = now() returning id`,
        [c.whatsapp, c.responsavel, c.nome_loja],
      );
      await consultar(
        `insert into whatsapp_mensagens (contato_id, direcao, autor, tipo, texto, wa_id, status, respondida) values ($1, 'saida', 'followup', 'template', $2, $3, 'sent', true)`,
        [w.id, marca(modelo), waId],
      );
      resumo.enviados++;
    } catch (e) {
      resumo.erros.push(`${c.nome_loja}: ${(e as Error).message}`.slice(0, 200));
    }
  }
  return resumo;
}
