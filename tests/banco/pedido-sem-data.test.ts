import type pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { proximoDiaComEntrega } from "@/lib/regras/funcionamento";
import { hojeSP, somarDias } from "@/lib/regras/horario";
import { DIA_A_COMBINAR } from "@/lib/regras/rota-semanal";
import { URL, conectar, zerar } from "./ajuda";

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ host: "teste" }) }));
vi.mock("next/server", () => ({ after: () => {} }));
vi.mock("@/lib/push", () => ({ avisarEquipe: async () => {} }));
vi.mock("@/lib/rota", () => ({ distanciaAteCliente: async () => 60 }));

describe.skipIf(!URL)("pedido do catálogo sem data em Angra", () => {
  let c: pg.Client;
  let banana: string;
  let acoes: typeof import("@/app/pedir/acoes");
  const amanha = proximoDiaComEntrega(somarDias(hojeSP(), 1));
  const depois = proximoDiaComEntrega(somarDias(amanha, 1));

  beforeAll(async () => {
    process.env.DATABASE_URL = URL;
    c = await conectar();
    banana = (await c.query(`select id from v_produtos where ativo and categoria = 'acai' and tamanho_litros = 10 limit 1`)).rows[0].id;
    acoes = await import("@/app/pedir/acoes");
  });
  afterAll(() => c.end());
  beforeEach(() => zerar(c));

  const pedir = (cidade: string, bairro: string, tipo: "entrega" | "retirada" = "entrega") =>
    acoes.enviarPedidoCatalogo({
      whatsapp: "21900000033", loja: "Loja", logradouro: "Rua A", numero: "1", bairro, cidade, uf: "RJ", tipo, forma_pagamento: "pix",
      data: depois, itens: [{ produto_id: banana, quantidade: 5 }], inicio: Date.now() - 60_000,
    });
  const ler = async (codigo: string) =>
    (await c.query(`select data_agendada::text as data, observacoes from pedidos where codigo_acompanhamento = $1`, [codigo])).rows[0] as { data: string; observacoes: string | null };

  it("Angra entra sem data para o cliente e com aviso para a equipe, e continua assim depois de alterar", async () => {
    const r = await pedir("Angra dos Reis", "Frade");
    if (!r.ok) throw new Error(r.erro);
    expect(r.mensagem).toContain("Entrega com dia a combinar");
    const p = await ler(r.codigo);
    expect(p.data).toBe(amanha);
    expect(p.observacoes).toContain(DIA_A_COMBINAR);

    const a = await acoes.alterarPedidoCatalogo({ codigo: r.codigo, tipo: "entrega", forma_pagamento: "pix", data: depois, itens: [{ produto_id: banana, quantidade: 6 }] });
    if (!a.ok) throw new Error(a.erro);
    expect(a.mensagem).toContain("Entrega com dia a combinar");
    expect((await ler(r.codigo)).observacoes!.split(DIA_A_COMBINAR)).toHaveLength(2);

    const ret = await acoes.alterarPedidoCatalogo({ codigo: r.codigo, tipo: "retirada", forma_pagamento: "pix", data: depois, itens: [{ produto_id: banana, quantidade: 6 }] });
    expect(ret.ok).toBe(true);
    expect(await ler(r.codigo)).toMatchObject({ data: depois, observacoes: expect.not.stringContaining(DIA_A_COMBINAR) });
  });

  it("Paraty também pede sem data", async () => {
    const r = await pedir("Paraty", "Centro");
    if (!r.ok) throw new Error(r.erro);
    expect((await ler(r.codigo)).observacoes).toContain(DIA_A_COMBINAR);
  });

  it("outras regiões e retirada continuam com o dia escolhido", async () => {
    for (const r of [await pedir("Itaguaí", "Centro"), await pedir("Angra dos Reis", "Frade", "retirada")]) {
      if (!r.ok) throw new Error(r.erro);
      const p = await ler(r.codigo);
      expect(p.data).toBe(depois);
      expect(p.observacoes ?? "").not.toContain(DIA_A_COMBINAR);
    }
  });
});
