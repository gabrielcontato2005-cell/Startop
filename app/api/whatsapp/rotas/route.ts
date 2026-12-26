import { NextResponse, type NextRequest } from "next/server";
import { avisarRotaDeAmanha } from "@/lib/rotas-regiao";

// Aviso diário da rota de amanhã (17h de Brasília), pelo cron do vercel.json com o mesmo CRON_SECRET do follow-up.
// Fica em /api/whatsapp/ porque o proxy libera esse caminho sem login.

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const segredo = process.env.CRON_SECRET;
  if (!segredo || req.headers.get("authorization") !== `Bearer ${segredo}`) {
    return new NextResponse("Proibido", { status: 401 });
  }
  return NextResponse.json(await avisarRotaDeAmanha());
}
