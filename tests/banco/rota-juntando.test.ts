import type pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { hojeSP, somarDias } from "@/lib/regras/horario";
import { URL, conectar, zerar } from "./ajuda";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/push", () => ({ avisarEquipe: async () => {} }));

describe.skipIf(!URL)("caixas juntadas para a rota sair", () => {
  let c: pg.Client;
  let rotas: typeof import("@/lib/rotas-regiao");
  const hoje = hojeSP();

  beforeAll(async () => {
    process.env.DATABASE_URL = URL;
    c = await conectar();
    rotas = await import("@/lib/rotas-regiao");
  });
  afterAll(() => c.end());
  beforeEach(() => zerar(c));

  const pedido = async (cidade: string, caixas: number, status: string, data: string, tipo = "entrega") => {
    const id = (await c.query(`insert into clientes (nome_loja, cidade) values ('Loja', $1) returning id`, [cidade])).rows[0].id;
    await c.query(`insert into pedidos (cliente_id, tipo, status, data_agendada, forma_pagamento, total_caixas) values ($1, $2, $3, $4, 'pix', $5)`, [id, tipo, status, data, caixas]);
  };

  it("soma os pedidos de todos os clientes de Angra e Paraty que ainda vão sair", async () => {
    const ontem = somarDias(hoje, -1);
    await pedido("Angra dos Reis", 40, "novo", ontem); // dia provisório vencido continua contando
    await pedido("Paraty", 30, "confirmado", somarDias(hoje, 3));
    await pedido("Angra dos Reis", 50, "confirmado", ontem); // sem baixa: não conta
    await pedido("Angra dos Reis", 50, "cancelado", hoje);
    await pedido("Angra dos Reis", 50, "novo", hoje, "retirada");
    await pedido("Itaguaí", 50, "novo", hoje);
    const r = await rotas.rotaJuntandoDe({ cidade: "Angra dos Reis", bairro: "Frade" });
    expect(r).toMatchObject({ caixas: 70, pedidos: 2, minimo: 100 });
    expect(rotas.resumoJuntando(r!)).toBe("Rota de Angra e Paraty: 70 de 100 caixas, faltam 30");
    await pedido("Paraty", 30, "novo", hoje);
    expect(rotas.resumoJuntando((await rotas.rotaJuntandoDe({ cidade: "Paraty" }))!)).toContain("já dá para marcar o dia");
    expect(await rotas.rotaJuntandoDe({ cidade: "Itaguaí" })).toBeNull();
  });
});
