import { ehUuid } from "@/lib/dados";
import { consultarUm } from "@/lib/db";
import { usuarioLogado } from "@/lib/sessao";
import { baixarMidia } from "@/lib/whatsapp/api";

const TIPOS = ["image/jpeg", "image/png", "image/webp", "audio/ogg", "audio/mpeg", "audio/mp4", "audio/aac", "audio/amr"];

/** Foto ou áudio que o cliente mandou no WhatsApp (id = da mensagem). Fica na Meta, que só entrega com o token do robô. */
export async function GET(req: Request, { params }: RouteContext<"/whatsapp/midia/[id]">) {
  const u = await usuarioLogado();
  if (!u || u.perfil === "entregador") return new Response("Sem permissão", { status: 403 });
  const { id } = await params;
  const m = ehUuid(id)
    ? await consultarUm<{ midia_id: string }>(
        `select midia_id from whatsapp_mensagens where id = $1 and direcao = 'entrada' and tipo in ('image', 'audio') and midia_id is not null`,
        [id],
      )
    : null;
  if (!m) return new Response("Arquivo não encontrado", { status: 404 });
  try {
    const { dados, mime } = await baixarMidia(m.midia_id);
    const tipo = mime.split(";")[0].trim();
    if (!TIPOS.includes(tipo)) return new Response("Formato não aceito", { status: 415 });
    const headers: Record<string, string> = {
      "Content-Type": tipo,
      "Cache-Control": "private, max-age=86400",
      "X-Content-Type-Options": "nosniff",
      "Accept-Ranges": "bytes",
    };
    // o iPhone só toca áudio se o servidor responder aos pedaços que ele pede
    const pedaco = /^bytes=(\d+)-(\d*)$/.exec(req.headers.get("range") ?? "");
    if (pedaco) {
      const de = Number(pedaco[1]);
      const ate = Math.min(pedaco[2] ? Number(pedaco[2]) : Infinity, dados.length - 1);
      if (de > ate) return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${dados.length}` } });
      return new Response(new Uint8Array(dados.subarray(de, ate + 1)), {
        status: 206,
        headers: { ...headers, "Content-Range": `bytes ${de}-${ate}/${dados.length}` },
      });
    }
    return new Response(new Uint8Array(dados), { headers });
  } catch (e) {
    console.error("whatsapp mídia", e);
    return new Response("A Meta não entregou o arquivo. Ele pode ter expirado.", { status: 502 });
  }
}
