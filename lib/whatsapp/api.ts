import "server-only";
import { consultarUm } from "@/lib/db";

// API oficial do WhatsApp (Cloud API da Meta). Não tem mensalidade: a Meta só cobra modelos (templates)
// mandados fora da janela de 24 h. Variáveis na Vercel:
//   WHATSAPP_TOKEN            token permanente de um usuário do sistema do portfólio (whatsapp_business_messaging)
//   WHATSAPP_PHONE_NUMBER_ID  id do número no Gerenciador do WhatsApp (não é o telefone). Se whatsapp_config.phone_number_id
//                             estiver preenchido (⚙️ Robô), ele vale no lugar deste: troca o número sem redeploy.
//   WHATSAPP_APP_SECRET       chave secreta do app da Meta, para conferir que o webhook veio mesmo da Meta
//   WHATSAPP_VERIFY_TOKEN     palavra qualquer, a mesma digitada no cadastro do webhook
//   WHATSAPP_GRAPH_VERSION    opcional (padrão v27.0)

const versao = () => process.env.WHATSAPP_GRAPH_VERSION || "v27.0";
// WHATSAPP_API_BASE só para testes locais (servidor falso no lugar da Meta)
const base = () => process.env.WHATSAPP_API_BASE || `https://graph.facebook.com/${versao()}`;

export function whatsappConfigurado() {
  return Boolean(process.env.WHATSAPP_TOKEN && process.env.WHATSAPP_PHONE_NUMBER_ID);
}

/** Id do número: o do ⚙️ Robô (banco) vale antes do da Vercel. */
export async function idDoNumero(): Promise<string | undefined> {
  const c = await consultarUm<{ phone_number_id: string | null }>(`select phone_number_id from whatsapp_config where id`).catch(() => null);
  return c?.phone_number_id?.trim() || process.env.WHATSAPP_PHONE_NUMBER_ID;
}

async function chamar<T>(caminho: string, corpo: unknown): Promise<T> {
  const r = await fetch(`${base()}/${await idDoNumero()}/${caminho}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.WHATSAPP_TOKEN}`, "Content-Type": "application/json" },
    body: JSON.stringify(corpo),
    signal: AbortSignal.timeout(15000),
    cache: "no-store",
  });
  const json = (await r.json().catch(() => ({}))) as T & { error?: { message?: string; code?: number } };
  if (!r.ok) throw new Error(`WhatsApp ${r.status}: ${json.error?.message ?? "erro"} (${json.error?.code ?? "?"})`);
  return json;
}

type Enviada = { messages?: { id: string }[] };

/** Texto livre: só funciona até 24 h depois da última mensagem do cliente. Devolve o id da mensagem. */
export async function enviarTexto(para: string, corpo: string): Promise<string | null> {
  const r = await chamar<Enviada>("messages", {
    messaging_product: "whatsapp",
    recipient_type: "individual",
    to: para,
    type: "text",
    text: { body: corpo, preview_url: true },
  });
  return r.messages?.[0]?.id ?? null;
}

/** Imagem por link público (ex.: tabela de preços), com legenda opcional. Devolve o id da mensagem. */
export async function enviarImagem(para: string, link: string, legenda?: string): Promise<string | null> {
  const r = await chamar<Enviada>("messages", {
    messaging_product: "whatsapp",
    recipient_type: "individual",
    to: para,
    type: "image",
    image: { link, ...(legenda ? { caption: legenda } : {}) },
  });
  return r.messages?.[0]?.id ?? null;
}

/** Modelo aprovado no Gerenciador do WhatsApp, com as variáveis {{1}}, {{2}}... do corpo. */
export async function enviarModelo(para: string, nome: string, idioma: string, variaveis: string[]): Promise<string | null> {
  const r = await chamar<Enviada>("messages", {
    messaging_product: "whatsapp",
    to: para,
    type: "template",
    template: {
      name: nome,
      language: { code: idioma },
      ...(variaveis.length ? { components: [{ type: "body", parameters: variaveis.map((t) => ({ type: "text", text: t })) }] } : {}),
    },
  });
  return r.messages?.[0]?.id ?? null;
}

/** Marca como lida e mostra "digitando..." enquanto o robô pensa (some sozinho em até 25 s ou quando a resposta chega). */
export async function marcarLidaDigitando(waId: string) {
  await chamar("messages", {
    messaging_product: "whatsapp",
    status: "read",
    message_id: waId,
    typing_indicator: { type: "text" },
  }).catch((e) => console.error("whatsapp lida", e));
}

/** Baixa áudio/foto que o cliente mandou. A URL da Meta vale 5 minutos e exige o token. */
export async function baixarMidia(midiaId: string): Promise<{ dados: Buffer; mime: string }> {
  const auth = { Authorization: `Bearer ${process.env.WHATSAPP_TOKEN}` };
  const info = await fetch(`${base()}/${midiaId}`, { headers: auth, signal: AbortSignal.timeout(10000), cache: "no-store" });
  if (!info.ok) throw new Error(`mídia ${info.status}`);
  const { url, mime_type } = (await info.json()) as { url: string; mime_type: string };
  const arq = await fetch(url, { headers: auth, signal: AbortSignal.timeout(20000), cache: "no-store" });
  if (!arq.ok) throw new Error(`download da mídia ${arq.status}`);
  return { dados: Buffer.from(await arq.arrayBuffer()), mime: mime_type };
}

// WHATSAPP_WABA_ID opcional; padrão = conta do 21 99085-0677
const waba = () => process.env.WHATSAPP_WABA_ID || "1226886296339794";

export const MODELO_NAO_EXISTE = "não existe na Meta";

/** Cadastra um modelo só de texto, com o nome da pessoa em {{1}}. A Meta analisa antes de liberar. Devolve o status inicial. */
export async function criarModelo(nome: string, idioma: string, corpo: string): Promise<string> {
  const r = await fetch(`${base()}/${waba()}/message_templates`, {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.WHATSAPP_TOKEN}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      name: nome,
      language: idioma,
      category: "MARKETING",
      components: [{ type: "BODY", text: corpo, example: { body_text: [["Maria"]] } }],
    }),
    signal: AbortSignal.timeout(15000),
    cache: "no-store",
  });
  const j = (await r.json().catch(() => ({}))) as { status?: string; error?: { message?: string; error_user_msg?: string } };
  if (!r.ok) throw new Error(`modelo ${nome} não cadastrado: ${j.error?.error_user_msg ?? j.error?.message ?? r.status}`);
  return j.status ?? "PENDING";
}

/** Status do modelo na Meta (APPROVED, PENDING, REJECTED...). */
export async function statusDoModelo(nome: string): Promise<string> {
  try {
    const r = await fetch(`${base()}/${waba()}/message_templates?name=${encodeURIComponent(nome)}&fields=name,status,language`, {
      headers: { Authorization: `Bearer ${process.env.WHATSAPP_TOKEN}` },
      signal: AbortSignal.timeout(10000),
      cache: "no-store",
    });
    const j = (await r.json().catch(() => ({}))) as { data?: { name: string; status: string }[]; error?: { message?: string } };
    if (!r.ok) return `não consegui ler (${j.error?.message ?? r.status})`;
    return j.data?.find((m) => m.name === nome)?.status ?? MODELO_NAO_EXISTE;
  } catch (e) {
    return `não consegui ler (${(e as Error).message})`;
  }
}
