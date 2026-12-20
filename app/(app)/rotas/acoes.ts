"use server";

import { revalidatePath } from "next/cache";
import { consultar } from "@/lib/db";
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
