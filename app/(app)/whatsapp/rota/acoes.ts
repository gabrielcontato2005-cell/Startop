"use server";

import { redirect } from "next/navigation";
import { exigirDono } from "@/lib/sessao";
import { lerConfigWhatsapp } from "@/lib/whatsapp/processar";
import { avisarDaRota } from "@/lib/whatsapp/rota-da-semana";

export async function dispararAvisoDaRota() {
  await exigirDono();
  const r = await avisarDaRota((await lerConfigWhatsapp()).modelo_idioma);
  const q = new URLSearchParams({ enviados: String(r.enviados), aguardando: String(r.aguardando), erros: String(r.erros.length) });
  if (r.parou) q.set("parou", "1");
  if (r.erros.length) q.set("detalhe", r.erros.slice(0, 3).join(" | "));
  redirect(`/whatsapp/rota?${q}`);
}
