import type pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { URL, conectar } from "./ajuda";

const falso = vi.hoisted(() => ({ textos: [] as string[], modelos: [] as string[], status: "não existe na Meta", falhar: "" }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/regras/horario", async (real) => ({ ...(await real<typeof import("@/lib/regras/horario")>()), hojeSP: () => "2026-12-28" }));
vi.mock("@/lib/whatsapp/api", () => ({
  MODELO_NAO_EXISTE: "não existe na Meta",
  whatsappConfigurado: () => true,
  statusDoModelo: async () => falso.status,
  criarModelo: async () => (falso.status = "PENDING"),
  enviarTexto: async (para: string) => {
    if (para === falso.falhar) throw new Error("falhou");
    falso.textos.push(para);
    return `t-${Math.random()}`;
  },
  enviarModelo: async (para: string) => {
    falso.modelos.push(para);
    return `m-${Math.random()}`;
  },
}));

describe.skipIf(!URL)("aviso da rota da semana", () => {
  let c: pg.Client;
  let rota: typeof import("@/lib/whatsapp/rota-da-semana");
  const limpar = async () => {
    await c.query(`delete from whatsapp_contatos where whatsapp like '55249000001%'`);
    await c.query(`delete from pedidos where cliente_id in (select id from clientes where whatsapp like '55249000001%')`);
    await c.query(`delete from clientes where whatsapp like '55249000001%'`);
  };
  /** marca todo mundo da lista, como a tela */
  const avisar = async (id: "angra_paraty" | "paracambi" = "angra_paraty") => rota.avisarDaRota(id, "pt_BR", (await rota.contatosDaRota(id)).map((x) => x.id));
  beforeAll(async () => {
    process.env.DATABASE_URL = URL;
    c = await conectar();
    rota = await import("@/lib/whatsapp/rota-da-semana");
  });
  afterAll(async () => {
    await limpar();
    await c.end();
  });
  beforeEach(async () => {
    Object.assign(falso, { textos: [], modelos: [], status: "não existe na Meta", falhar: "" });
    await limpar();
    const novo = (fim: string, cidade: string, horas: number, etapa = "interessado") =>
      c.query(`insert into whatsapp_contatos (whatsapp, nome, cidade, etapa, ultima_entrada_em) values ($1, 'Ana', $2, $3, now() - make_interval(hours => $4))`, [`55249000001${fim}`, cidade, etapa, horas]);
    await novo("01", "Angra dos Reis", 1);
    await novo("02", "Paraty", 50);
    await novo("03", "Itaguaí", 1);
    await novo("04", "Angra dos Reis", 1, "nao_incomodar");
    await novo("05", "Angra dos Reis", 1, "fechou");
    await novo("06", "Angra - Frade", 2);
    await c.query(`insert into whatsapp_mensagens (contato_id, direcao, autor, texto, status) select id, 'saida', 'equipe', 'estamos montando uma rota para angra', 'sent' from whatsapp_contatos where whatsapp = '5524900000106'`);
  });

  it("manda uma vez só, na hora para quem escreveu há pouco e depois da aprovação para os outros", async () => {
    const [a, b] = await Promise.all([avisar(), avisar()]);
    expect(falso.textos).toEqual(["5524900000101"]);
    expect(a.enviados + b.enviados).toBe(1);
    expect(falso.modelos).toEqual([]);
    expect(a.aguardando).toBe(1);

    falso.status = "APPROVED";
    await avisar();
    await avisar();
    expect(falso.modelos).toEqual(["5524900000102"]);
    expect(falso.textos).toHaveLength(1);
  });

  it("quem falhou pode receber de novo", async () => {
    falso.falhar = "5524900000101";
    expect((await avisar()).erros).toHaveLength(1);
    falso.falhar = "";
    expect((await avisar()).enviados).toBe(1);
  });

  it("Paracambi: chama também quem já comprou, só os marcados, e deixa de fora quem está com pedido aberto", async () => {
    const cliente = async (fim: string, status: string) => {
      const { id } = (await c.query(`insert into clientes (nome_loja, responsavel, whatsapp, cidade) values ('Loja', 'Bruna', $1, 'Paracambi') returning id`, [`55249000001${fim}`])).rows[0];
      await c.query(`insert into pedidos (cliente_id, tipo, status, data_agendada, forma_pagamento) values ($1, 'entrega', $2, '2026-12-20', 'pix')`, [id, status]);
    };
    await cliente("11", "entregue");
    await cliente("12", "novo");
    await c.query(`insert into whatsapp_contatos (whatsapp, nome, cidade, etapa, ultima_entrada_em) values ('5524900000113', 'Ana', 'Paracambi', 'interessado', now()), ('5524900000114', 'Leo', 'Mendes', 'interessado', now())`);
    const lista = await rota.contatosDaRota("paracambi");
    expect(lista.map((x) => x.whatsapp.slice(-2)).sort()).toEqual(["11", "13", "14"]);
    falso.status = "APPROVED";
    const ids = lista.filter((x) => x.cidade === "Paracambi").map((x) => x.id);
    expect((await rota.avisarDaRota("paracambi", "pt_BR", ids)).enviados).toBe(2);
    expect([falso.textos, falso.modelos]).toEqual([["5524900000113"], ["5524900000111"]]);
    expect((await avisar("paracambi")).enviados).toBe(1); // só o de Mendes, que tinha ficado desmarcado
    expect(falso.modelos).toHaveLength(1);
  });
});
