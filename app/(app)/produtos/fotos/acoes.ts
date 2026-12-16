"use server";

import { revalidatePath } from "next/cache";
import { consultar } from "@/lib/db";
import { ehUuid } from "@/lib/dados";
import { exigirDono } from "@/lib/sessao";
import { SUPABASE_URL, supabaseAdmin } from "@/lib/supabase";

const BUCKET = "catalogo";
const TIPOS: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "video/mp4": "mp4",
  "video/quicktime": "mov",
  "video/webm": "webm",
};

export type Envio = { ok: true; caminho: string; token: string; url: string } | { ok: false; erro: string };

/** Link de envio direto do celular para o Storage (o arquivo não passa pelo servidor do site, que tem limite de tamanho). */
export async function prepararEnvio(saborId: string, tipo: "foto" | "video", mime: string): Promise<Envio> {
  await exigirDono();
  if (!ehUuid(saborId) || !["foto", "video"].includes(tipo)) return { ok: false, erro: "Sabor inválido." };
  const ext = TIPOS[mime];
  if (!ext || (tipo === "foto") !== mime.startsWith("image/")) {
    return { ok: false, erro: tipo === "foto" ? "Escolha uma foto (JPG, PNG ou WEBP)." : "Escolha um vídeo (MP4 ou MOV)." };
  }
  const caminho = `${saborId}/${tipo}-${Date.now()}.${ext}`;
  const { data, error } = await supabaseAdmin().storage.from(BUCKET).createSignedUploadUrl(caminho);
  if (error || !data) {
    console.error(error);
    return { ok: false, erro: "Não deu para preparar o envio. Tente de novo." };
  }
  return { ok: true, caminho, token: data.token, url: `${SUPABASE_URL}/storage/v1/object/public/${BUCKET}/${caminho}` };
}

/** Grava (ou tira, com url null) a foto ou o vídeo do sabor. */
export async function salvarMidia(saborId: string, tipo: "foto" | "video", url: string | null): Promise<{ erro?: string }> {
  await exigirDono();
  if (!ehUuid(saborId) || !["foto", "video"].includes(tipo)) return { erro: "Sabor inválido." };
  const base = `${SUPABASE_URL}/storage/v1/object/public/${BUCKET}/${saborId}/`;
  if (url !== null && !url.startsWith(base)) return { erro: "Endereço inválido." };
  await consultar(`update sabores set ${tipo === "foto" ? "foto_url" : "video_url"} = $2 where id = $1`, [saborId, url]);
  revalidatePath("/produtos/fotos");
  revalidatePath("/pedir");
  return {};
}
