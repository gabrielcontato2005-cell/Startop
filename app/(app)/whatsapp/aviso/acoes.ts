"use server";

import { redirect } from "next/navigation";
import { exigirDono } from "@/lib/sessao";
import { dispararAviso } from "@/lib/whatsapp/aviso";

export async function enviarAviso(dados: FormData) {
  await exigirDono();
  const modelo = String(dados.get("modelo") ?? "").trim();
  const idioma = String(dados.get("idioma") ?? "pt_BR").trim() || "pt_BR";
  if (!/^[a-z0-9_]{1,512}$/.test(modelo) || dados.get("confirmo") !== "sim") redirect(`/whatsapp/aviso?modelo=${encodeURIComponent(modelo)}&erro=confirmar`);
  const r = await dispararAviso(modelo, idioma);
  const q = new URLSearchParams({ modelo, enviados: String(r.enviados), pulados: String(r.pulados), erros: String(r.erros.length) });
  if (r.erros.length) q.set("detalhe", r.erros.slice(0, 3).join(" | "));
  redirect(`/whatsapp/aviso?${q}`);
}
