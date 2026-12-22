"use server";

import { revalidatePath } from "next/cache";
import type { EstadoAcao } from "@/components/formulario";
import { consultar, emTransacao, mensagemDoBanco } from "@/lib/db";
import { ehUuid } from "@/lib/dados";
import { exigirUsuario } from "@/lib/sessao";

/** Quem está na rua (entregador incluso) marca a degustação confirmada como feita. */
export async function marcarDegustacaoFeita(dados: FormData) {
  await exigirUsuario();
  const id = String(dados.get("id") ?? "");
  if (!ehUuid(id)) return;
  await consultar(`update degustacoes set status = 'feita' where id = $1 and status = 'confirmada'`, [id]);
  revalidatePath("/rotas");
  revalidatePath("/whatsapp/degustacoes");
}

/**
 * Entregou e recebeu na porta: dá baixa na entrega e no pagamento juntos, para o lucro entrar na conta na hora.
 * O valor é sempre o que falta no banco, nunca o que veio da tela.
 */
export async function entregarEReceber(_: EstadoAcao, dados: FormData): Promise<EstadoAcao> {
  const u = await exigirUsuario();
  const id = String(dados.get("id") ?? "");
  const forma = String(dados.get("forma") ?? "");
  const recebeu = dados.get("recebeu") === "sim";
  if (!ehUuid(id)) return { erro: "Pedido inválido." };
  if (recebeu && !["pix", "dinheiro", "cartao_credito"].includes(forma)) return { erro: "Escolha a forma de pagamento." };
  try {
    await emTransacao(async (q) => {
      const [p] = await q<{ status: string; falta: number }>(
        `select status, total_centavos - pago_centavos as falta from pedidos where id = $1 for update`,
        [id],
      );
      // dois toques seguidos: o segundo não repete o pagamento
      if (p?.status !== "saiu_para_entrega") return;
      await q(`select mudar_status_pedido($1, 'entregue', $2, null, false)`, [id, u.id]);
      if (recebeu && p.falta > 0) {
        await q(`insert into pagamentos (pedido_id, valor_centavos, forma, recebido_por, observacao) values ($1, $2, $3, $4, 'Recebido na entrega')`, [id, p.falta, forma, u.id]);
      }
    });
  } catch (e) {
    return { erro: mensagemDoBanco(e) };
  }
  for (const caminho of ["/rotas", "/pedidos", `/pedidos/${id}`, "/"]) revalidatePath(caminho);
  return null;
}
