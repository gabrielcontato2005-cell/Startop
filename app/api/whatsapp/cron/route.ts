import { NextResponse, type NextRequest } from "next/server";
import { rodarFollowup } from "@/lib/whatsapp/followup";
import { responderEsperando } from "@/lib/whatsapp/processar";

// Follow-up diário do vendedor do WhatsApp. A Vercel chama pelo cron do vercel.json com
// "Authorization: Bearer <CRON_SECRET>" (a variável CRON_SECRET precisa existir na Vercel).

export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function GET(req: NextRequest) {
  const segredo = process.env.CRON_SECRET;
  if (!segredo || req.headers.get("authorization") !== `Bearer ${segredo}`) {
    return new NextResponse("Proibido", { status: 401 });
  }
  // primeiro quem escreveu e ficou sem resposta (ex.: faltou saldo da IA de madrugada)
  const esperando = await responderEsperando(15).catch((e) => (console.error("esperando", e), 0));
  const r = await rodarFollowup();
  return NextResponse.json({ ...r, esperando });
}
