import type pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { URL, conectar, criarUsuario, lote, salvarPedido, zerar } from "./ajuda";

let usuario = "";
vi.mock("server-only", () => ({}));
vi.mock("next/server", () => ({ after: () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/sessao", () => ({
  exigirEquipe: async () => ({ id: usuario, perfil: "dono" }),
  exigirUsuario: async () => ({ id: usuario, perfil: "dono" }),
}));

describe.skipIf(!URL)("ações de pedido", () => {
  let c: pg.Client;
  let banana: string;
  let acoes: typeof import("@/app/(app)/pedidos/acoes");

  beforeAll(async () => {
    process.env.DATABASE_URL = URL;
    c = await conectar();
    usuario = await criarUsuario(c, "dono@startop.test", "dono");
    banana = (await c.query(`select id from v_produtos where ativo and categoria = 'acai' and tamanho_litros = 10 limit 1`)).rows[0].id;
    acoes = await import("@/app/(app)/pedidos/acoes");
  });
  afterAll(() => c.end());
  beforeEach(async () => {
    await zerar(c);
    await lote(c, usuario, [{ produto_id: banana, quantidade: 100 }]);
  });

  const cliente = async () => (await c.query(`insert into clientes (nome_loja, distancia_km) values ('Loja', 10) returning id`)).rows[0].id as string;
  const ler = async (id: string) => (await c.query(`select status, desconto_centavos::int, total_centavos::int, pago_centavos::int from pedidos where id = $1`, [id])).rows[0];
  const pagar = (id: string, valor: string) => {
    const d = new FormData();
    d.set("id", id);
    d.set("valor", valor);
    d.set("forma", "pix");
    return acoes.registrarPagamento(null, d);
  };

  it("toque duplo no pagamento registra uma vez só", async () => {
    const id = await salvarPedido(c, usuario, await cliente(), [{ produto_id: banana, quantidade: 2 }]);
    const total = (await ler(id)).total_centavos;
    const valor = (total / 100).toFixed(2).replace(".", ",");
    const r = await Promise.all([pagar(id, valor), pagar(id, valor)]);
    expect(r.every((x) => x?.ok)).toBe(true);
    expect((await ler(id)).pago_centavos).toBe(total);
    // outro valor num pedido já pago também não entra
    expect(await pagar(id, "10,00")).toEqual({ erro: "Este pedido já está pago." });
  });

  it("dois pagamentos parciais diferentes entram", async () => {
    const id = await salvarPedido(c, usuario, await cliente(), [{ produto_id: banana, quantidade: 2 }]);
    await pagar(id, "10,00");
    await pagar(id, "20,00");
    expect((await ler(id)).pago_centavos).toBe(3000);
  });

  describe("editar pedido do catálogo com os R$ 40 do 1º pedido", () => {
    const editar = async (quantidade: number, extra: Partial<import("@/app/(app)/pedidos/acoes").EnvioPedido> = {}) => {
      const cli = await cliente();
      const id = await salvarPedido(c, usuario, cli, [{ produto_id: banana, quantidade: 30 }], { confirmar: false });
      await c.query(`update itens_pedido set desconto_centavos = 6000, total_centavos = total_centavos - 6000 where pedido_id = $1`, [id]);
      await c.query(`update pedidos set desconto_centavos = 10000, total_centavos = total_centavos - 10000 where id = $1`, [id]);
      const r = await acoes.salvarPedido({
        id, cliente_id: cli, tipo: "entrega", data_agendada: "2026-12-23", hora_agendada: null, forma_pagamento: "pix", taxa_entrega_centavos: null,
        observacoes: "", itens: [{ produto_id: banana, quantidade }], confirmar: false, liberar_minimo: false, forcar_estoque: false, ...extra,
      });
      expect(r).toEqual({ ok: true, id });
      return ler(id);
    };

    it("continua com 30 caixas ou mais, e salvar sem confirmar não confirma", async () => {
      expect(await editar(32)).toMatchObject({ status: "novo", desconto_centavos: 32 * 200 + 4000 });
    });
    it("sai quando fica abaixo de 30, vira retirada ou vira fiado", async () => {
      expect((await editar(29)).desconto_centavos).toBe(29 * 200);
      expect((await editar(32, { tipo: "retirada" })).desconto_centavos).toBe(32 * 200);
      expect((await editar(32, { fiado: true })).desconto_centavos).toBe(0);
    });
  });
});
