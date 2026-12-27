// Regras puras do vendedor do WhatsApp: leitura do webhook da Meta, quando mandar follow-up e como dividir respostas.
// Sem banco e sem rede, para dar para testar.

import { createHmac, timingSafeEqual } from "node:crypto";
import type Anthropic from "@anthropic-ai/sdk";

export type EntradaWhatsapp = {
  wa_id: string;
  de: string;
  nome_perfil: string | null;
  tipo: string;
  /** texto que o robô e a equipe leem; no áudio fica vazio até a transcrição */
  texto: string;
  midia_id: string | null;
  midia_mime: string | null;
  quando: Date;
  /** anúncio de clique para o WhatsApp que trouxe a pessoa */
  anuncio: Record<string, unknown> | null;
};

export type StatusWhatsapp = { wa_id: string; status: string; erro: string | null };

/** Mensagem que a equipe mandou pelo app do celular (só existe com coexistência; fica pronto se um dia usar). */
export type EcoWhatsapp = { wa_id: string; para: string; texto: string; tipo: string; quando: Date };

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === "object" ? (v as Obj) : {});
const lista = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const texto = (v: unknown): string => (typeof v === "string" ? v : "");

/** Texto legível de uma mensagem do WhatsApp, por tipo. */
export function textoDaMensagem(m: Obj): string {
  const tipo = texto(m.type);
  switch (tipo) {
    case "text":
      return texto(obj(m.text).body);
    case "button":
      return texto(obj(m.button).text);
    case "interactive": {
      const i = obj(m.interactive);
      return texto(obj(i.button_reply).title) || texto(obj(i.list_reply).title);
    }
    case "image":
      return ["[foto]", texto(obj(m.image).caption)].filter(Boolean).join(" ");
    case "video":
      return ["[vídeo]", texto(obj(m.video).caption)].filter(Boolean).join(" ");
    case "document":
      return ["[documento]", texto(obj(m.document).filename), texto(obj(m.document).caption)].filter(Boolean).join(" ");
    case "location": {
      const l = obj(m.location);
      const onde = [texto(l.name), texto(l.address)].filter(Boolean).join(", ");
      return `[localização] ${onde} (${l.latitude}, ${l.longitude})`.trim();
    }
    case "sticker":
      return "[figurinha]";
    case "reaction":
      return `[reagiu com ${texto(obj(m.reaction).emoji) || "emoji"}]`;
    case "contacts":
      return "[contato compartilhado]";
    case "audio":
      return "";
    default:
      return `[${tipo || "mensagem"}]`;
  }
}

function midiaDe(m: Obj): { id: string | null; mime: string | null } {
  const tipo = texto(m.type);
  if (!["audio", "image", "video", "document", "sticker"].includes(tipo)) return { id: null, mime: null };
  const x = obj(m[tipo]);
  return { id: texto(x.id) || null, mime: texto(x.mime_type) || null };
}

/** Separa o que chegou no webhook: mensagens de clientes, status das nossas mensagens e ecos do app. */
export function lerWebhook(corpo: unknown): { entradas: EntradaWhatsapp[]; status: StatusWhatsapp[]; ecos: EcoWhatsapp[] } {
  const entradas: EntradaWhatsapp[] = [];
  const status: StatusWhatsapp[] = [];
  const ecos: EcoWhatsapp[] = [];
  for (const entry of lista(obj(corpo).entry)) {
    for (const change of lista(obj(entry).changes)) {
      const c = obj(change);
      const v = obj(c.value);
      if (c.field === "smb_message_echoes") {
        for (const e of lista(v.message_echoes)) {
          const m = obj(e);
          ecos.push({ wa_id: texto(m.id), para: texto(m.to), texto: textoDaMensagem(m), tipo: texto(m.type), quando: new Date(Number(m.timestamp) * 1000) });
        }
        continue;
      }
      if (c.field && c.field !== "messages") continue;
      const nomes = new Map<string, string>();
      for (const ct of lista(v.contacts)) {
        const x = obj(ct);
        nomes.set(texto(x.wa_id), texto(obj(x.profile).name));
      }
      for (const msg of lista(v.messages)) {
        const m = obj(msg);
        const de = texto(m.from);
        if (!de || !texto(m.id)) continue;
        const midia = midiaDe(m);
        const ref = obj(m.referral);
        entradas.push({
          wa_id: texto(m.id),
          de,
          nome_perfil: nomes.get(de) || null,
          tipo: texto(m.type) || "text",
          texto: textoDaMensagem(m),
          midia_id: midia.id,
          midia_mime: midia.mime,
          quando: new Date(Number(m.timestamp) * 1000),
          anuncio: Object.keys(ref).length ? ref : null,
        });
      }
      for (const s of lista(v.statuses)) {
        const x = obj(s);
        const erro = obj(lista(x.errors)[0]);
        status.push({
          wa_id: texto(x.id),
          status: texto(x.status),
          erro: Object.keys(erro).length ? [erro.code, texto(erro.title), texto(obj(erro.error_data).details)].filter(Boolean).join(" · ") : null,
        });
      }
    }
  }
  return { entradas, status, ecos };
}

/** Confere a assinatura X-Hub-Signature-256 que a Meta manda com o segredo do app. */
export function assinaturaValida(corpoBruto: string, cabecalho: string | null, segredo: string): boolean {
  if (!cabecalho?.startsWith("sha256=")) return false;
  const esperado = createHmac("sha256", segredo).update(corpoBruto, "utf8").digest();
  const recebido = Buffer.from(cabecalho.slice(7), "hex");
  return recebido.length === esperado.length && timingSafeEqual(recebido, esperado);
}

/** Pedido claro para parar de receber mensagens. Frases longas e "cancelar" (pode ser o pedido) ficam para a IA entender. */
export function pediuParaParar(t: string): boolean {
  const s = t
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z ]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return /^(parar|pare|para|sair|stop|descadastrar|remover|nao quero mais|nao quero receber|para de mandar|pare de mandar|nao me mande mais|me tira da lista)( mensagem| mensagens| por favor| pf)?$/.test(s);
}

/**
 * Divide a resposta da IA em balões, como uma pessoa escreve no WhatsApp: separa por linha em branco,
 * junta pedaços pequenos e corta no limite de 4.096 caracteres da Meta. No máximo `max` balões.
 */
export function dividirResposta(t: string, max = 4): string[] {
  const partes = t
    .replace(/\r/g, "")
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean);
  const baloes: string[] = [];
  for (const p of partes) {
    const ultimo = baloes.at(-1);
    if (ultimo !== undefined && (ultimo.length < 15 || baloes.length >= max)) baloes[baloes.length - 1] = `${ultimo}\n\n${p}`;
    else baloes.push(p);
  }
  return baloes.flatMap((b) => {
    const pedacos: string[] = [];
    for (let i = 0; i < b.length; i += 4000) pedacos.push(b.slice(i, i + 4000));
    return pedacos;
  });
}

export const ETAPAS_FECHADAS = ["fechou", "perdido", "nao_incomodar"] as const;

export type ContatoFollowup = {
  etapa: string;
  robo_ativo: boolean;
  robo_pausado_ate: Date | null;
  ultima_entrada_em: Date | null;
  ultima_saida_em: Date | null;
  followups_enviados: number;
  ultimo_followup_em: Date | null;
  /** já recebeu a mensagem de encerramento e não escreveu mais nada depois */
  encerramento_enviado?: boolean;
};

export type ConfigFollowup = { followup_max: number; followup_modelos: string; /** modelo de encerramento aprovado na Meta */ encerramento_pronto?: boolean };

/**
 * Encerramento leve de quem sumiu (pedido do dono, 26/12): vai no 2º contato sem resposta e é o último
 * ("a gente para de gastar tempo com pessoas que nem vão comprar").
 * Perguntar "posso encerrar?" e voltar a insistir no dia seguinte viraria cobrança.
 */
export const ENCERRAMENTO = {
  modelo: "encerrar_atendimento",
  corpo: "Oi, {{1}}! Como não tive retorno, posso encerrar o atendimento por aqui?",
  /** trecho fixo, para achar no histórico quem já recebeu */
  marca: "Como não tive retorno, posso encerrar o atendimento",
  aposContatos: 1,
} as const;

export type DecisaoFollowup = { tipo: "livre" } | { tipo: "modelo"; modelo: string } | null;

const HORA = 3600_000;

/**
 * Follow-up diário de quem parou de responder: no máximo 1 a cada 20 h, até o limite configurado.
 * Dentro das 24 h desde a última mensagem do cliente a Meta deixa texto livre (a IA escreve);
 * fora disso só modelo aprovado, em rodízio, e no 2º contato o encerramento, que é o último.
 */
export function decidirFollowup(c: ContatoFollowup, cfg: ConfigFollowup, agora: Date): DecisaoFollowup {
  if ((ETAPAS_FECHADAS as readonly string[]).includes(c.etapa)) return null;
  if (!c.robo_ativo) return null;
  if (c.robo_pausado_ate && c.robo_pausado_ate > agora) return null;
  if (c.encerramento_enviado) return null;
  if (c.followups_enviados >= cfg.followup_max) return null;
  const t = agora.getTime();
  const ultima = Math.max(c.ultima_entrada_em?.getTime() ?? 0, c.ultima_saida_em?.getTime() ?? 0);
  if (ultima === 0 || t - ultima < 20 * HORA) return null;
  if (c.ultimo_followup_em && t - c.ultimo_followup_em.getTime() < 20 * HORA) return null;
  // a última palavra foi do cliente e ninguém respondeu: isso é atendimento atrasado, não follow-up
  if (c.ultima_entrada_em && (!c.ultima_saida_em || c.ultima_entrada_em > c.ultima_saida_em)) return null;
  if (c.ultima_entrada_em && t - c.ultima_entrada_em.getTime() < 24 * HORA - 15 * 60_000) return { tipo: "livre" };
  if (cfg.encerramento_pronto && c.followups_enviados >= ENCERRAMENTO.aposContatos) return { tipo: "modelo", modelo: ENCERRAMENTO.modelo };
  const modelos = cfg.followup_modelos
    .split(",")
    .map((m) => m.trim())
    .filter(Boolean);
  if (!modelos.length) return null;
  return { tipo: "modelo", modelo: modelos[c.followups_enviados % modelos.length] };
}

/** Primeiro nome para o modelo ("Oi, João"). Sem nome, "tudo bem". */
export function primeiroNome(nome: string | null | undefined): string {
  const n = (nome ?? "").trim().split(/\s+/)[0] ?? "";
  if (!n || /\d/.test(n) || n.length > 20) return "tudo bem";
  return n.charAt(0).toUpperCase() + n.slice(1).toLowerCase();
}

export type MensagemHistorico = { direcao: "entrada" | "saida"; autor: string; texto: string | null; tipo: string; criado_em: string; /** mensagem do cliente ainda sem resposta */ pendente?: boolean };

/** O que a equipe já disse ao cliente, para o robô não falar outra coisa depois. Vazio se ninguém da equipe escreveu. */
export function falasDaEquipe(h: MensagemHistorico[], limite = 6): string {
  const falas = h.filter((m) => m.direcao === "saida" && m.autor === "equipe" && m.texto?.trim()).slice(-limite);
  if (!falas.length) return "";
  return [
    "ATENÇÃO, uma pessoa da equipe já escreveu nesta conversa. O que ela disse vale mais que as suas regras e que o que você disse antes. Continue a partir daí, sem contradizer, sem repetir e sem oferecer de novo o que ela já resolveu:",
    ...falas.map((m) => `- "${m.texto!.trim().replace(/\s+/g, " ").slice(0, 300)}"`),
  ].join("\n");
}

/**
 * Histórico do banco no formato do Claude: cliente = user; robô, equipe e follow-up = assistant.
 * O que o cliente escreveu e ainda não foi respondido vai para o fim, mesmo que tenha chegado enquanto o robô
 * mandava a resposta anterior: senão a última mensagem seria a do robô e ele acharia que o cliente sumiu.
 */
export function montarHistorico(h: MensagemHistorico[]): Anthropic.Beta.BetaMessageParam[] {
  const msgs: Anthropic.Beta.BetaMessageParam[] = [];
  for (const m of [...h.filter((x) => !x.pendente), ...h.filter((x) => x.pendente)]) {
    const t = (m.texto ?? "").trim() || `[${m.tipo}]`;
    if (m.direcao === "entrada") msgs.push({ role: "user", content: t });
    else msgs.push({ role: "assistant", content: m.autor === "equipe" ? `(mensagem escrita por uma pessoa da equipe) ${t}` : t });
  }
  // a conversa precisa começar pelo cliente (ex.: quando a primeira mensagem foi um modelo de follow-up)
  if (msgs[0]?.role !== "user") msgs.unshift({ role: "user", content: "[início da conversa]" });
  // a última precisa ser do cliente
  if (msgs.at(-1)?.role !== "user") msgs.push({ role: "user", content: "[o cliente não respondeu ainda]" });
  return msgs;
}

