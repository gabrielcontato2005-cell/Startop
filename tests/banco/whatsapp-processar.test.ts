import type pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { MensagemHistorico } from "@/lib/regras/whatsapp";
import { URL, conectar, criarUsuario, salvarPedido, zerar } from "./ajuda";

const falso = vi.hoisted(() => ({
  responder: vi.fn(),
  avisar: vi.fn(async () => {}),
  semSaldo: vi.fn(async () => {}),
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
vi.mock("@/lib/whatsapp/vendedor", () => ({
  iaConfigurada: () => true,
  ligarLeadDoFormulario: async () => {},
  responder: falso.responder,
  semSaldoIa: (e: unknown) => String(e).includes("credit balance"),
  avisarSemSaldo: falso.semSaldo,
}));

const semEfeito = { chamouEquipe: null, pausou: false, etapa: null, imagens: [] };

describe.skipIf(!URL)("resposta do robô", () => {
  let c: pg.Client;
  let processar: (id: string) => Promise<boolean>;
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
    falso.semSaldo.mockClear();
    falso.enviados.length = 0;
    await zerar(c);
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

  it("se a equipe escreve enquanto o robô pensa, a resposta do robô não sai", async () => {
    await chega("onde posso provar?");
    falso.responder.mockImplementation(async () => {
      await c.query(`insert into whatsapp_mensagens (contato_id, direcao, autor, texto, status) values ($1, 'saida', 'equipe', 'temos clientes aí perto', 'sent')`, [contato]);
      await c.query(`update whatsapp_mensagens set respondida = true where contato_id = $1`, [contato]);
      return { texto: "Quer uma degustação?", efeitos: semEfeito };
    });
    await processar(contato);
    expect(falso.enviados).toEqual([]);

    // na próxima pergunta o robô volta, já com o que a equipe disse no histórico
    await chega("e o preço?");
    falso.responder.mockImplementation(async (_c: unknown, h: MensagemHistorico[]) => {
      expect(h.some((m) => m.autor === "equipe")).toBe(true);
      return { texto: "Segue a tabela", efeitos: semEfeito };
    });
    await processar(contato);
    expect(falso.enviados).toEqual(["Segue a tabela"]);
  });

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

  it("agradecimento sai sem gastar IA e só uma vez", async () => {
    await chega("OK obrigado");
    await processar(contato);
    expect(falso.enviados).toEqual(["Por nada! Quando precisar, é só me chamar aqui 😊"]);
    await chega("Igualmente");
    await processar(contato);
    expect(falso.enviados).toHaveLength(1);
    expect(falso.responder).not.toHaveBeenCalled();
    expect(await pendentes()).toBe(0);
  });

  it("aviso de pedido do catálogo é confirmado sem IA e explica a rota semanal", async () => {
    const usuario = await criarUsuario(c, "dono@startop.test", "dono");
    const cli = (await c.query(`insert into clientes (nome_loja, cidade, distancia_km) values ('Loja rota', 'Angra dos Reis', 10) returning id`)).rows[0].id;
    const banana = (await c.query(`select id from v_produtos where ativo and categoria = 'acai' and tamanho_litros = 10 limit 1`)).rows[0].id;
    const id = await salvarPedido(c, usuario, cli, [{ produto_id: banana, quantidade: 2 }], { confirmar: false });
    const codigo = `t-${Math.random().toString(36).slice(2)}`;
    const numero = (await c.query(`update pedidos set codigo_acompanhamento = $2 where id = $1 returning numero`, [id, codigo])).rows[0].numero;
    await chega(`Olá! Acabei de fazer o pedido nº ${numero} pelo catálogo.\nLoja: Loja rota\n\n• 2x Banana\n\nTotal estimado: R$ 1,00\nAcompanhar: https://s.app/pedir/p/${codigo}`);
    await processar(contato);
    expect(falso.responder).not.toHaveBeenCalled();
    expect(falso.enviados.join("\n")).toContain(`pedido nº ${numero}`);
    expect(falso.enviados.join("\n")).toContain("rotas semanais");
    expect((await c.query(`select etapa from whatsapp_contatos where id = $1`, [contato])).rows[0].etapa).toBe("fechou");

    // e o pedido já aparece na rota da região e do dia dele
    const { rotaDoPedido, rotasMontadas } = await import("@/lib/rotas-regiao");
    const dia = (await c.query(`select data_agendada::text as d from pedidos where id = $1`, [id])).rows[0].d;
    const angra = (await rotasMontadas(dia, dia)).find((r) => r.regiao === "angra");
    expect(angra).toMatchObject({ paradas: 1, caixas: 2, aConfirmar: 1 });
    expect(await rotaDoPedido(id)).toContain("1 parada, 2 caixas (1 a confirmar)");
    await c.query(`update pedidos set status = 'cancelado' where id = $1`, [id]);
    expect(await rotasMontadas(dia, dia)).toEqual([]);
    expect(await rotaDoPedido(id)).toBe("");
  });

  it("sem saldo: um aviso só, e quem ficou esperando é respondido depois", async () => {
    await chega("quanto é a caixa?", 3600);
    falso.responder.mockRejectedValueOnce(new Error("Your credit balance is too low"));
    expect(await processar(contato)).toBe(false);
    expect(falso.enviados).toEqual([]);
    expect(falso.semSaldo).toHaveBeenCalledTimes(1);
    expect(falso.avisar).not.toHaveBeenCalled();
    const { contarEsperando, responderEsperando } = await import("@/lib/whatsapp/processar");
    expect(await contarEsperando()).toBe(1);
    falso.responder.mockResolvedValue({ texto: "R$ 98", efeitos: semEfeito });
    await responderEsperando();
    expect(falso.enviados).toEqual(["R$ 98"]);
    expect(falso.responder.mock.lastCall![3].tarefa).toContain("demora");
    expect(await contarEsperando()).toBe(0);
  });
});
