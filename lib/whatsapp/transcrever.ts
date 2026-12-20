import "server-only";

// Transcrição dos áudios do WhatsApp (ogg/opus). Qualquer serviço no formato /audio/transcriptions serve.
// Padrão: Groq (Whisper), que tem cota grátis. Variáveis:
//   TRANSCRICAO_CHAVE   chave do serviço (obrigatória para entender áudio)
//   TRANSCRICAO_URL     opcional (padrão https://api.groq.com/openai/v1/audio/transcriptions)
//   TRANSCRICAO_MODELO  opcional (padrão whisper-large-v3-turbo)

export function transcricaoConfigurada() {
  return Boolean(process.env.TRANSCRICAO_CHAVE);
}

export async function transcreverAudio(dados: Buffer, mime: string): Promise<string> {
  const chave = process.env.TRANSCRICAO_CHAVE;
  if (!chave) throw new Error("TRANSCRICAO_CHAVE não configurada");
  const url = process.env.TRANSCRICAO_URL || "https://api.groq.com/openai/v1/audio/transcriptions";
  const extensao = mime.includes("mpeg") ? "mp3" : mime.includes("mp4") || mime.includes("aac") ? "m4a" : "ogg";
  const form = new FormData();
  form.append("file", new Blob([new Uint8Array(dados)], { type: mime.split(";")[0] }), `audio.${extensao}`);
  form.append("model", process.env.TRANSCRICAO_MODELO || "whisper-large-v3-turbo");
  form.append("language", "pt");
  form.append("response_format", "json");
  // vocabulário da casa ajuda o Whisper a acertar nomes de sabores e da marca
  form.append("prompt", "Conversa de WhatsApp sobre caixas de açaí e sorvete da StarTop, Itaguaí, Costa Verde.");
  const r = await fetch(url, { method: "POST", headers: { Authorization: `Bearer ${chave}` }, body: form, signal: AbortSignal.timeout(30000) });
  if (!r.ok) throw new Error(`transcrição ${r.status}: ${(await r.text()).slice(0, 200)}`);
  const json = (await r.json()) as { text?: string };
  return (json.text ?? "").trim();
}
