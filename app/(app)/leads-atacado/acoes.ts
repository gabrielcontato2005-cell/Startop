"use server";

import { revalidatePath } from "next/cache";
import { consultar } from "@/lib/db";
import { exigirDono } from "@/lib/sessao";

const STATUS = ["novo", "em_contato", "degustacao", "fechado", "perdido"];

export async function mudarStatusLeadAtacado(dados: FormData) {
  await exigirDono();
  const id = String(dados.get("id") ?? "");
  const status = String(dados.get("status") ?? "");
  if (!/^[0-9a-f-]{36}$/.test(id) || !STATUS.includes(status)) return;
  await consultar(`update leads_atacado set status = $2 where id = $1`, [id, status]);
  revalidatePath("/leads-atacado");
  revalidatePath("/leads-ao-vivo");
}
