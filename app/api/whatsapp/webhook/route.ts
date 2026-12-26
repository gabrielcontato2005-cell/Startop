import { after, NextResponse, type NextRequest } from "next/server";
import { assinaturaValida } from "@/lib/regras/whatsapp";
import { chamarLeadsSemMensagem } from "@/lib/whatsapp/boas-vindas";
import { processarContato, receberWebhook, responderEsperando } from "@/lib/whatsapp/processar";

// Webhook da API oficial do WhatsApp. Cadastro no app da Meta: URL https://<site>/api/whatsapp/webhook,
// token de verificação = WHATSAPP_VERIFY_TOKEN, campo "messages" (e "smb_message_echoes" com coexistência).

export const dynamic = "force-dynamic";
// o robô responde depois do 200 (after): transcrever áudio, várias voltas de IA e mensagens seguidas cabem nesse tempo
export const maxDuration = 300;

/** A Meta confere o webhook uma vez, no cadastro. */
export async function GET(req: NextRequest) {
  const p = req.nextUrl.searchParams;
  const token = process.env.WHATSAPP_VERIFY_TOKEN;
  if (token && p.get("hub.mode") === "subscribe" && p.get("hub.verify_token") === token) {
    return new NextResponse(p.get("hub.challenge") ?? "", { status: 200 });
  }
  return new NextResponse("Proibido", { status: 403 });
}

export async function POST(req: NextRequest) {
  const bruto = await req.text();
  const segredo = process.env.WHATSAPP_APP_SECRET;
  // sem o segredo do app não dá para saber se veio da Meta: recusa (fora o ambiente de desenvolvimento)
  if (segredo ? !assinaturaValida(bruto, req.headers.get("x-hub-signature-256"), segredo) : process.env.NODE_ENV === "production") {
    return new NextResponse("Assinatura inválida", { status: 401 });
  }
  let corpo: unknown;
  try {
    corpo = JSON.parse(bruto);
  } catch {
    return new NextResponse("JSON inválido", { status: 400 });
  }
  try {
    const contatos = await receberWebhook(corpo);
    if (contatos.length) {
      after(async () => {
        const respostas = await Promise.all(
          contatos.map((id) =>
            processarContato(id).catch((e) => {
              console.error("whatsapp processar", e);
              return false;
            }),
          ),
        );
        // a IA voltou a responder (saldo novo): aproveita e responde quem tinha ficado sem resposta
        if (respostas.some(Boolean)) await responderEsperando(10).catch((e) => console.error("whatsapp esperando", e));
      });
    }
    // rede de segurança da 1ª mensagem do formulário: qualquer evento da Meta confere quem ficou sem conversa
    after(() => chamarLeadsSemMensagem().catch((e) => console.error("boas-vindas formulario", e)));
  } catch (e) {
    // devolve 200 mesmo assim: senão a Meta reenvia em loop e pode desligar o webhook
    console.error("whatsapp webhook", e);
  }
  return NextResponse.json({ ok: true });
}
