import type pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { MensagemHistorico } from "@/lib/regras/whatsapp";
import { URL, conectar } from "./ajuda";

const falso = vi.hoisted(() => ({
  responder: vi.fn(),
  avisar: vi.fn(async () => {}),
  enviados: [] as string[],
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/push", () => ({ avisarEquipe: falso.avisar }));
vi.mock("@/lib/whatsapp/api", () => ({
  whatsappConfigurado: () => true,
  marcarLidaDigitando: async () => {},
  baixarMidia: async () => ({}),
  enviarImagem: async () => "img",
  enviarTexto: async (_: string, t: string) => {
    falso.enviados.push(t);
    return `saida-${falso.enviados.length}-${Math.random()}`;
  },
}));
vi.mock("@/lib/whatsapp/vendedor", () => ({ iaConfigurada: () => true, ligarLeadDoFormulario: async () => {}, responder: falso.responder }));

const semEfeito = { chamouEquipe: null, pausou: false, etapa: null, imagens: [] };

describe.skipIf(!URL)("resposta do robô", () => {
  let c: pg.Client;
  let processar: (id: string) => Promise<void>;
  let contato: string;

  beforeAll(async () => {
    process.env.DATABASE_URL = URL;
    // as esperas (6 s, 5 s) passam 50 vezes mais rápido
    const real = globalThis.setTimeout;
    vi.stubGlobal("setTimeout", (f: () => void, ms = 0) => real(f, ms / 50));
    c = await conectar();
    processar = (await import("@/lib/whatsapp/processar")).processarContato;
  });
  afterAll(async () => {
    vi.unstubAllGlobals();
    await c.query(`delete from whatsapp_contatos where whatsapp = '5521900000009'`);
    await c.end();
  });
  beforeEach(async () => {
    falso.responder.mockReset();
    falso.avisar.mockClear();
    falso.enviados.length = 0;
    await c.query(`update whatsapp_config set robo_ligado = true`);
    await c.query(`delete from whatsapp_contatos where whatsapp = '5521900000009'`);
    contato = (await c.query(`insert into whatsapp_contatos (whatsapp, etapa) values ('5521900000009', 'conversando') returning id`)).rows[0].id;
  });

  const chega = (texto: string, segundosAtras = 10) =>
    c.query(
      `insert into whatsapp_mensagens (contato_id, direcao, autor, tipo, texto, wa_id, criado_em)
       values ($1, 'entrada', 'cliente', 'text', $2, $3, now() - make_interval(secs => $4))`,
      [contato, texto, `entrada-${Math.random()}`, segundosAtras],
    );
  const pendentes = async () =>
    (await c.query(`select count(*)::int as n from whatsapp_mensagens where contato_id = $1 and direcao = 'entrada' and not respondida`, [contato])).rows[0].n;

  it("mensagem que chega enquanto o robô escreve é respondida uma vez, como pergunta nova", async () => {
    await chega("quanto é a caixa?", 20);
    const vistos: MensagemHistorico[][] = [];
    falso.responder.mockImplementation(async (_c: unknown, h: MensagemHistorico[]) => {
      vistos.push(h);
      if (vistos.length === 1) await chega("e entrega em Angra?", 0);
      return { texto: `resposta ${vistos.length}`, efeitos: semEfeito };
    });
    await processar(contato);
    expect(falso.enviados).toEqual(["resposta 1", "resposta 2"]);
    expect(vistos[1].filter((m) => m.pendente).map((m) => m.texto)).toEqual(["e entrega em Angra?"]);
    expect(await pendentes()).toBe(0);
  });

  it("dois avisos ao mesmo tempo dão uma resposta só e não apitam à toa", async () => {
    await chega("oi");
    falso.responder.mockResolvedValue({ texto: "olá", efeitos: semEfeito });
    await Promise.all([processar(contato), processar(contato)]);
    expect(falso.enviados).toEqual(["olá"]);
    expect(falso.avisar).not.toHaveBeenCalled();
  });

  it("responde quem pediu para parar e voltou a escrever", async () => {
    await c.query(`update whatsapp_contatos set etapa = 'nao_incomodar' where id = $1`, [contato]);
    await chega("quero 10 caixas");
    falso.responder.mockResolvedValue({ texto: "claro", efeitos: semEfeito });
    await processar(contato);
    expect(falso.enviados).toEqual(["claro"]);
  });

  it("robô pausado não responde e avisa a equipe", async () => {
    await c.query(`update whatsapp_contatos set robo_pausado_ate = now() + interval '1 hour' where id = $1`, [contato]);
    await chega("oi");
    await processar(contato);
    expect(falso.responder).not.toHaveBeenCalled();
    expect(falso.avisar).toHaveBeenCalledOnce();
  });

  it("resposta vazia da IA avisa a equipe", async () => {
    await chega("oi");
    falso.responder.mockResolvedValue({ texto: "", efeitos: semEfeito });
    await processar(contato);
    expect(falso.avisar).toHaveBeenCalledOnce();
  });
});
