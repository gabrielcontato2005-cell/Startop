import "server-only";
import { createHash } from "node:crypto";

// API de Conversões da Meta: manda o evento também pelo servidor, que não é bloqueado por adblock nem pelo iOS.
// O mesmo event_id vai no pixel do navegador, e a Meta junta os dois (não conta em dobro).
// Liga sozinho quando META_PIXEL_ID (ou NEXT_PUBLIC_META_PIXEL_ID) e META_CAPI_TOKEN estão configurados.

const sha256 = (v: string) => createHash("sha256").update(v.trim().toLowerCase()).digest("hex");

export type EventoMeta = {
  nome: string;
  id: string;
  url: string | null;
  ip: string | null;
  userAgent: string | null;
  fbp?: string | null;
  fbc?: string | null;
  telefone?: string | null;
  primeiroNome?: string | null;
  cidade?: string | null;
  dados?: Record<string, string | number>;
};

export function capiAtiva() {
  return Boolean((process.env.META_PIXEL_ID ?? process.env.NEXT_PUBLIC_META_PIXEL_ID) && process.env.META_CAPI_TOKEN);
}

export function montarEventoMeta(e: EventoMeta, agoraS = Math.floor(Date.now() / 1000)) {
  const user_data: Record<string, string | string[]> = {};
  if (e.telefone) user_data.ph = [sha256(e.telefone.replace(/\D/g, ""))];
  if (e.primeiroNome) user_data.fn = [sha256(e.primeiroNome)];
  if (e.cidade) user_data.ct = [sha256(e.cidade.normalize("NFD").replace(/[̀-ͯ\s]/g, ""))];
  user_data.country = [sha256("br")];
  if (e.ip) user_data.client_ip_address = e.ip;
  if (e.userAgent) user_data.client_user_agent = e.userAgent;
  if (e.fbp) user_data.fbp = e.fbp;
  if (e.fbc) user_data.fbc = e.fbc;
  return {
    event_name: e.nome,
    event_time: agoraS,
    event_id: e.id,
    action_source: "website",
    ...(e.url ? { event_source_url: e.url } : {}),
    user_data,
    ...(e.dados ? { custom_data: e.dados } : {}),
  };
}

/** Sem `destino`, usa o pixel da Ápice (META_PIXEL_ID + META_CAPI_TOKEN). O atacado StarTop passa o pixel dele. */
export async function enviarEventosMeta(eventos: EventoMeta[], destino?: { pixel: string | null; token: string | null }) {
  const pixel = destino ? destino.pixel : (process.env.META_PIXEL_ID ?? process.env.NEXT_PUBLIC_META_PIXEL_ID);
  const token = destino ? destino.token : process.env.META_CAPI_TOKEN;
  if (!pixel || !token || eventos.length === 0) return;
  const versao = process.env.META_API_VERSION ?? "v26.0";
  const corpo: Record<string, unknown> = { data: eventos.map((e) => montarEventoMeta(e)) };
  if (process.env.META_TEST_EVENT_CODE) corpo.test_event_code = process.env.META_TEST_EVENT_CODE;
  try {
    const r = await fetch(`https://graph.facebook.com/${versao}/${pixel}/events?access_token=${encodeURIComponent(token)}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(corpo),
      signal: AbortSignal.timeout(8000),
    });
    if (!r.ok) console.error("Meta CAPI respondeu", r.status, await r.text().catch(() => ""));
  } catch (err) {
    console.error("Meta CAPI falhou", err);
  }
}
