"use server";

import { revalidatePath } from "next/cache";
import { consultar } from "@/lib/db";
import { exigirDono } from "@/lib/sessao";

const STATUS = ["novo", "em_contato", "reuniao", "fechado", "perdido"];

export async function mudarStatusLead(dados: FormData) {
  await exigirDono();
  const id = String(dados.get("id") ?? "");
  const status = String(dados.get("status") ?? "");
  if (!/^[0-9a-f-]{36}$/.test(id) || !STATUS.includes(status)) return;
  await consultar(`update leads set status = $2 where id = $1`, [id, status]);
  revalidatePath("/leads");
}
