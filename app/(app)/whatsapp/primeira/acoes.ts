"use server";

import { redirect } from "next/navigation";
import { exigirDono } from "@/lib/sessao";
import { enviarPrimeiraMensagem } from "@/lib/whatsapp/followup";
import { lerConfigWhatsapp } from "@/lib/whatsapp/processar";

const TEMPERATURAS = ["quente", "morno", "frio"];

export async function dispararPrimeira(dados: FormData) {
  await exigirDono();
  const temps = dados.getAll("temperatura").map(String).filter((t) => TEMPERATURAS.includes(t));
  if (dados.get("confirmo") !== "sim" || !temps.length) redirect("/whatsapp/primeira?erro=confirmar");
  const r = await enviarPrimeiraMensagem(await lerConfigWhatsapp(), { temperaturas: temps, limite: 100 });
  const q = new URLSearchParams({ enviados: String(r.enviados), erros: String(r.erros.length) });
  if (r.parou) q.set("parou", "1");
  if (r.erros.length) q.set("detalhe", r.erros.slice(0, 3).join(" | "));
  redirect(`/whatsapp/primeira?${q}`);
}
