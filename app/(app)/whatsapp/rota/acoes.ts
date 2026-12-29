"use server";

import { redirect } from "next/navigation";
import { ROTAS_AVISADAS, type RotaAvisadaId } from "@/lib/regras/rota-semanal";
import { exigirDono } from "@/lib/sessao";
import { lerConfigWhatsapp } from "@/lib/whatsapp/processar";
import { avisarDaRota, modeloDaRota } from "@/lib/whatsapp/rota-da-semana";

function rotaDe(dados: FormData): RotaAvisadaId {
  const id = String(dados.get("rota"));
  if (!Object.hasOwn(ROTAS_AVISADAS, id)) throw new Error("Rota desconhecida.");
  return id as RotaAvisadaId;
}

export async function dispararAvisoDaRota(dados: FormData) {
  await exigirDono();
  const rota = rotaDe(dados);
  const r = await avisarDaRota(rota, (await lerConfigWhatsapp()).modelo_idioma, dados.getAll("contato").map(String));
  const q = new URLSearchParams({ rota, enviados: String(r.enviados), aguardando: String(r.aguardando), erros: String(r.erros.length) });
  if (r.parou) q.set("parou", "1");
  if (r.erros.length) q.set("detalhe", r.erros.slice(0, 3).join(" | "));
  redirect(`/whatsapp/rota?${q}`);
}

/** Manda só o texto para a Meta analisar, sem enviar nada a cliente. */
export async function pedirAprovacaoDaRota(dados: FormData) {
  await exigirDono();
  const rota = rotaDe(dados);
  const q = new URLSearchParams({ rota });
  try {
    await modeloDaRota(rota, (await lerConfigWhatsapp()).modelo_idioma);
    q.set("pedido", "1");
  } catch (e) {
    q.set("falha", (e as Error).message.slice(0, 200));
  }
  redirect(`/whatsapp/rota?${q}`);
}
