import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { ENCERRAMENTO, assinaturaValida, decidirFollowup, dividirResposta, lerWebhook, montarHistorico, pediuParaParar, primeiroNome, type ContatoFollowup } from "@/lib/regras/whatsapp";


const webhook = {
  object: "whatsapp_business_account",
  entry: [
    {
      id: "1",
      changes: [
        {
          field: "messages",
          value: {
            messaging_product: "whatsapp",
            metadata: { display_phone_number: "5521966513432", phone_number_id: "99" },
            contacts: [{ profile: { name: "João Açaí" }, wa_id: "552199998888" }],
            messages: [
              { from: "552199998888", id: "wamid.A", timestamp: "1766190000", type: "text", text: { body: "Oi, quanto custa a caixa?" } },
              { from: "552199998888", id: "wamid.B", timestamp: "1766190005", type: "audio", audio: { id: "MID1", mime_type: "audio/ogg; codecs=opus", voice: true } },
              { from: "552199998888", id: "wamid.C", timestamp: "1766190009", type: "image", image: { id: "MID2", mime_type: "image/jpeg", caption: "meu freezer" } },
              {
                from: "552199998888",
                id: "wamid.D",
                timestamp: "1766190010",
                type: "text",
                text: { body: "vi o anúncio" },
                referral: { source_type: "ad", source_id: "123", headline: "Açaí no atacado" },
              },
            ],
            statuses: [{ id: "wamid.X", status: "failed", recipient_id: "5521", errors: [{ code: 131047, title: "Re-engagement message" }] }],
          },
        },
        {
          field: "smb_message_echoes",
          value: { message_echoes: [{ from: "5521966513432", to: "552199998888", id: "wamid.E", timestamp: "1766190100", type: "text", text: { body: "Oi João, é o Gabriel" } }] },
        },
      ],
    },
  ],
};

describe("vendedor do WhatsApp", () => {
  it("lê mensagens, status e ecos do webhook", () => {
    const { entradas, status, ecos } = lerWebhook(webhook);
    expect(entradas).toHaveLength(4);
    expect(entradas[0]).toMatchObject({ wa_id: "wamid.A", de: "552199998888", nome_perfil: "João Açaí", texto: "Oi, quanto custa a caixa?", anuncio: null });
    expect(entradas[1]).toMatchObject({ tipo: "audio", texto: "", midia_id: "MID1" });
    expect(entradas[2]).toMatchObject({ tipo: "image", texto: "[foto] meu freezer", midia_id: "MID2" });
    expect(entradas[3].anuncio).toMatchObject({ headline: "Açaí no atacado" });
    expect(status[0]).toEqual({ wa_id: "wamid.X", status: "failed", erro: "131047 · Re-engagement message" });
    expect(ecos[0]).toMatchObject({ para: "552199998888", texto: "Oi João, é o Gabriel" });
    expect(lerWebhook({}).entradas).toEqual([]);
    expect(lerWebhook(null).entradas).toEqual([]);
  });

  it("confere a assinatura da Meta", () => {
    const corpo = JSON.stringify(webhook);
    const sig = "sha256=" + createHmac("sha256", "segredo").update(corpo).digest("hex");
    expect(assinaturaValida(corpo, sig, "segredo")).toBe(true);
    expect(assinaturaValida(corpo, sig, "outro")).toBe(false);
    expect(assinaturaValida(corpo + " ", sig, "segredo")).toBe(false);
    expect(assinaturaValida(corpo, null, "segredo")).toBe(false);
    expect(assinaturaValida(corpo, "sha256=abc", "segredo")).toBe(false);
  });

  it("entende pedido para parar só quando é claro", () => {
    expect(pediuParaParar("PARAR")).toBe(true);
    expect(pediuParaParar("Não quero mais!")).toBe(true);
    expect(pediuParaParar("pare de mandar mensagem")).toBe(true);
    expect(pediuParaParar("para quando é a entrega?")).toBe(false);
    expect(pediuParaParar("quero 10 caixas")).toBe(false);
    // pode ser o pedido: a IA pergunta
    expect(pediuParaParar("cancelar")).toBe(false);
  });

  it("mensagem ainda não respondida fica no fim, mesmo tendo chegado antes da última resposta", () => {
    const m = (direcao: "entrada" | "saida", texto: string, pendente = false) => ({ direcao, autor: direcao === "entrada" ? "cliente" : "robo", texto, tipo: "text", criado_em: "", pendente });
    expect(montarHistorico([m("entrada", "oi"), m("entrada", "tem ninho?", true), m("saida", "olá!")]).map((x) => x.content)).toEqual(["oi", "olá!", "tem ninho?"]);
  });

  it("divide a resposta em balões", () => {
    expect(dividirResposta("Oi, João!\n\nTemos sim.\n\nQuantas caixas você usa por semana?")).toEqual([
      "Oi, João!\n\nTemos sim.",
      "Quantas caixas você usa por semana?",
    ]);
    expect(dividirResposta("a".repeat(70) + "\n\n" + "b".repeat(70) + "\n\n" + "c".repeat(70), 2)).toHaveLength(2);
    expect(dividirResposta("x".repeat(9000))).toHaveLength(3);
    expect(dividirResposta("  ")).toEqual([]);
  });

  it("decide o follow-up diário", () => {
    const agora = new Date("2026-12-20T13:00:00Z");
    const h = (horas: number) => new Date(agora.getTime() - horas * 3600_000);
    const base: ContatoFollowup = {
      etapa: "interessado",
      robo_ativo: true,
      robo_pausado_ate: null,
      ultima_entrada_em: h(48),
      ultima_saida_em: h(47),
      followups_enviados: 0,
      ultimo_followup_em: null,
    };
    const cfg = { followup_max: 3, followup_modelos: "r1, r2" };
    expect(decidirFollowup(base, cfg, agora)).toEqual({ tipo: "modelo", modelo: "r1" });
    expect(decidirFollowup({ ...base, followups_enviados: 1, ultimo_followup_em: h(24) }, cfg, agora)).toEqual({ tipo: "modelo", modelo: "r2" });
    expect(decidirFollowup({ ...base, followups_enviados: 2, ultimo_followup_em: h(24) }, cfg, agora)).toEqual({ tipo: "modelo", modelo: "r1" });
    // dentro das 24 h: texto livre escrito pela IA
    expect(decidirFollowup({ ...base, ultima_entrada_em: h(22), ultima_saida_em: h(21) }, cfg, agora)).toEqual({ tipo: "livre" });
    // não manda
    expect(decidirFollowup({ ...base, followups_enviados: 3 }, cfg, agora)).toBeNull();
    expect(decidirFollowup({ ...base, etapa: "fechou" }, cfg, agora)).toBeNull();
    expect(decidirFollowup({ ...base, etapa: "nao_incomodar" }, cfg, agora)).toBeNull();
    expect(decidirFollowup({ ...base, robo_ativo: false }, cfg, agora)).toBeNull();
    expect(decidirFollowup({ ...base, robo_pausado_ate: new Date(agora.getTime() + 3600_000) }, cfg, agora)).toBeNull();
    expect(decidirFollowup({ ...base, ultima_saida_em: h(5) }, cfg, agora)).toBeNull();
    expect(decidirFollowup({ ...base, ultimo_followup_em: h(10) }, cfg, agora)).toBeNull();
    // cliente falou por último e ninguém respondeu: não é caso de follow-up
    expect(decidirFollowup({ ...base, ultima_saida_em: h(50) }, cfg, agora)).toBeNull();
    // veio do formulário e só recebeu o modelo de boas-vindas
    expect(decidirFollowup({ ...base, ultima_entrada_em: null, ultima_saida_em: h(24), followups_enviados: 1, ultimo_followup_em: h(24) }, cfg, agora)).toEqual({
      tipo: "modelo",
      modelo: "r2",
    });
    expect(decidirFollowup(base, { ...cfg, followup_modelos: " , " }, agora)).toBeNull();
  });

  it("encerramento: vai no 2º contato sem resposta, só se a Meta aprovou, e é o último", () => {
    const agora = new Date("2026-12-26T13:00:00Z");
    const h = (n: number) => new Date(agora.getTime() - n * 3600_000);
    const pronto = { followup_max: 365, followup_modelos: "r1,r2", encerramento_pronto: true };
    const c: ContatoFollowup = {
      etapa: "interessado", robo_ativo: true, robo_pausado_ate: null,
      ultima_entrada_em: h(72), ultima_saida_em: h(24), followups_enviados: 0, ultimo_followup_em: null,
    };
    expect(decidirFollowup(c, pronto, agora)).toEqual({ tipo: "modelo", modelo: "r1" });
    expect(decidirFollowup({ ...c, followups_enviados: 1 }, pronto, agora)).toEqual({ tipo: "modelo", modelo: "encerrar_atendimento" });
    expect(decidirFollowup({ ...c, followups_enviados: 9 }, pronto, agora)).toEqual({ tipo: "modelo", modelo: "encerrar_atendimento" });
    expect(decidirFollowup({ ...c, followups_enviados: 1 }, { ...pronto, encerramento_pronto: false }, agora)).toEqual({ tipo: "modelo", modelo: "r2" });
    expect(decidirFollowup({ ...c, followups_enviados: 2, encerramento_enviado: true }, pronto, agora)).toBeNull();
    expect(ENCERRAMENTO.corpo).toContain(ENCERRAMENTO.marca);
  });

  it("primeiro nome para o modelo", () => {
    expect(primeiroNome("joão da silva")).toBe("João");
    expect(primeiroNome("")).toBe("tudo bem");
    expect(primeiroNome("21999")).toBe("tudo bem");
  });

  it("monta o histórico começando e terminando no cliente", () => {
    const h = montarHistorico([
      { direcao: "saida", autor: "followup", texto: "[mensagem automática]", tipo: "template", criado_em: "" },
      { direcao: "entrada", autor: "cliente", texto: "oi", tipo: "text", criado_em: "" },
      { direcao: "saida", autor: "equipe", texto: "Oi!", tipo: "text", criado_em: "" },
    ]);
    expect(h[0]).toEqual({ role: "user", content: "[início da conversa]" });
    expect(h[3]).toEqual({ role: "assistant", content: "(mensagem escrita por uma pessoa da equipe) Oi!" });
    expect(h.at(-1)?.role).toBe("user");
  });
});
