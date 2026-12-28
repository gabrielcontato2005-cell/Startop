import type pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { hojeSP, somarDias } from "@/lib/regras/horario";
import { URL, conectar, zerar } from "./ajuda";

vi.mock("server-only", () => ({}));
const falso = vi.hoisted(() => ({ avisar: vi.fn<(...a: string[]) => Promise<void>>(async () => {}) }));
vi.mock("@/lib/push", () => ({ avisarEquipe: falso.avisar }));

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
  beforeEach(async () => {
    await zerar(c);
    falso.avisar.mockClear();
  });

  const pedido = async (cidade: string, caixas: number, status: string, data: string, tipo = "entrega") => {
    const id = (await c.query(`insert into clientes (nome_loja, cidade) values ('Loja', $1) returning id`, [cidade])).rows[0].id;
    await c.query(`insert into pedidos (cliente_id, tipo, status, data_agendada, forma_pagamento, total_caixas) values ($1, $2, $3, $4, 'pix', $5)`, [id, tipo, status, data, caixas]);
  };

  const caixasDe = async (lugar: string) => (await rotas.rotasJuntando()).find((r) => r.lugar === lugar);

  it("soma os pedidos de todos os clientes do lugar que ainda vão sair", async () => {
    const ontem = somarDias(hoje, -1);
    await pedido("Angra dos Reis", 40, "novo", ontem); // dia provisório vencido continua contando
    await pedido("Angra dos Reis", 30, "confirmado", somarDias(hoje, 3));
    await pedido("Angra dos Reis", 50, "confirmado", ontem); // sem baixa: não conta
    await pedido("Angra dos Reis", 50, "cancelado", hoje);
    await pedido("Angra dos Reis", 50, "novo", hoje, "retirada");
    await pedido("Paraty", 50, "novo", hoje);
    await pedido("Itaguaí", 50, "novo", hoje);
    expect(await caixasDe("angra")).toMatchObject({ caixas: 70, pedidos: 2, minimo: 100 });
    expect(await caixasDe("paraty")).toMatchObject({ caixas: 50, pedidos: 1 });
    expect(await rotas.resumoJuntando({ cidade: "Angra dos Reis", bairro: "Frade" })).toBe("Rota de Angra dos Reis: 70 de 100 caixas, faltam 30");
    expect(await rotas.resumoJuntando({ cidade: "Itaguaí" })).toBe("");
  });

  it("avisa a equipe só quando o lugar passa da quantidade", async () => {
    await pedido("Muriqui", 12, "novo", hoje);
    let conferir = await rotas.vigiarRotas();
    await pedido("Muriqui", 7, "novo", hoje);
    await conferir();
    expect(falso.avisar).not.toHaveBeenCalled();
    conferir = await rotas.vigiarRotas();
    await pedido("Muriqui", 1, "novo", hoje);
    await conferir();
    expect(falso.avisar).toHaveBeenCalledTimes(1);
    expect(falso.avisar.mock.calls[0].slice(0, 2)).toEqual(["🚚 Muriqui: já dá para entregar!", expect.stringContaining("Juntou 20 caixas em 3 pedidos")]);
    conferir = await rotas.vigiarRotas();
    await pedido("Muriqui", 5, "novo", hoje);
    await conferir();
    expect(falso.avisar).toHaveBeenCalledTimes(1);
  });
});
