import type pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { URL, conectar, criarUsuario, lote, salvarPedido, zerar } from "./ajuda";

vi.mock("server-only", () => ({}));

describe.skipIf(!URL)("venda ligada ao lead", () => {
  let c: pg.Client;
  let dono: string;
  let banana: string;
  let ligar: (pedido: string) => Promise<void>;

  beforeAll(async () => {
    c = await conectar();
    dono = await criarUsuario(c, "dono@startop.test");
    banana = (await c.query(`select id from v_produtos where ativo and categoria = 'acai' limit 1`)).rows[0].id;
    const { ligarVendaAoLead } = await import("@/lib/venda-do-lead");
    ligar = (pedido) => ligarVendaAoLead(async <T,>(sql: string, p: unknown[] = []) => (await c.query(sql, p)).rows as T[], pedido);
  });
  afterAll(() => c.end());
  beforeEach(async () => {
    await zerar(c);
    await c.query(`delete from leads_atacado; delete from whatsapp_contatos`);
    await lote(c, dono, [{ produto_id: banana, quantidade: 50 }]);
  });

  const cliente = async (whatsapp: string) =>
    (await c.query(`insert into clientes (nome_loja, whatsapp) values ('Loja', $1) returning id`, [whatsapp])).rows[0].id as string;
  const lead = (whatsapp: string, fonte: string | null, meio: string | null) =>
    c.query(
      `insert into leads_atacado (nome, whatsapp, pontuacao, temperatura, rota, utm_source, utm_medium, utm_campaign, criado_em) values ('L', $1, 50, 'morno', 'whatsapp', $2, $3, 'c', now() - interval '1 day')`,
      [whatsapp, fonte, meio],
    );
  const ler = async (pedido: string) =>
    (await c.query(`select p.origem_venda, (select status from leads_atacado limit 1) as lead from pedidos p where id = $1`, [pedido])).rows[0];
  const pedir = (cli: string, confirmar = true) => salvarPedido(c, dono, cli, [{ produto_id: banana, quantidade: 2 }], { confirmar });

  it("1ª compra de lead de anúncio vira tráfego e fecha o lead", async () => {
    await lead("5521999990001", "ig", "paid");
    const p = await pedir(await cliente("5521999990001"));
    await ligar(p);
    expect(await ler(p)).toEqual({ origem_venda: "trafego", lead: "fechado" });
  });

  it("lead sem anúncio fecha, mas a venda continua sem marca", async () => {
    await lead("5521999990002", null, null);
    const p = await pedir(await cliente("5521999990002"));
    await ligar(p);
    expect(await ler(p)).toEqual({ origem_venda: null, lead: "fechado" });
  });

  it("conversa que veio de anúncio de WhatsApp conta como tráfego", async () => {
    await c.query(`insert into whatsapp_contatos (whatsapp, anuncio, criado_em) values ('5521999990003', '{"source_id":"1"}', now() - interval '1 hour')`);
    const p = await pedir(await cliente("5521999990003"));
    await ligar(p);
    expect((await ler(p)).origem_venda).toBe("trafego");
  });

  it("não mexe em pedido não confirmado, 2ª compra nem origem marcada pela equipe", async () => {
    await lead("5521999990004", "ig", "paid");
    const cli = await cliente("5521999990004");
    const novo = await pedir(cli, false);
    await ligar(novo);
    expect(await ler(novo)).toEqual({ origem_venda: null, lead: "novo" });

    const primeiro = await pedir(cli);
    await c.query(`update pedidos set origem_venda = 'indicacao' where id = $1`, [primeiro]);
    await ligar(primeiro);
    expect((await ler(primeiro)).origem_venda).toBe("indicacao");
    const segundo = await pedir(cli);
    await ligar(segundo);
    expect((await ler(segundo)).origem_venda).toBeNull();
  });
});
