import { ehUuid } from "@/lib/dados";
import { usuarioLogado } from "@/lib/sessao";
import { assinaturaDaConversa } from "@/lib/whatsapp/processar";

/** Consulta leve que a conversa faz de tempos em tempos para saber se precisa recarregar. */
export async function GET(_req: Request, { params }: RouteContext<"/whatsapp/[id]/novidade">) {
  const u = await usuarioLogado();
  if (!u || u.perfil === "entregador") return new Response("Sem permissão", { status: 403 });
  const { id } = await params;
  if (!ehUuid(id)) return new Response("Não encontrada", { status: 404 });
  return Response.json({ assinatura: await assinaturaDaConversa(id) }, { headers: { "Cache-Control": "no-store" } });
}
