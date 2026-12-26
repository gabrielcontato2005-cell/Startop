import type pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { hojeSP, somarDias } from "@/lib/regras/horario";
import { URL, conectar, zerar } from "./ajuda";

const falso = vi.hoisted(() => ({ avisar: vi.fn(async () => {}), criar: vi.fn(), enviados: [] as string[] }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/push", () => ({ avisarEquipe: falso.avisar }));
vi.mock("@/lib/sessao", () => ({ exigirEquipe: async () => ({}), exigirDono: async () => ({}) }));
vi.mock("@/lib/whatsapp/api", () => ({
  whatsappConfigurado: () => true,
  enviarModelo: async () => "m",
  enviarTexto: async (_: string, t: string) => {
    falso.enviados.push(t);
    return `d-${Math.random()}`;
  },
}));
vi.mock("@anthropic-ai/sdk", () => ({
  default: class {
    beta = { messages: { create: falso.criar } };
  },
}));

const uso = { input_tokens: 1, output_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 };

describe.skipIf(!URL)("degustação: o robô anota, a equipe marca o dia", () => {
  let c: pg.Client;
  let contato: string;

  beforeAll(async () => {
    process.env.DATABASE_URL = URL;
    c = await conectar();
  });
  afterAll(async () => {
    await c.query(`delete from degustacoes where whatsapp = '5521900000019'`);
    await c.query(`delete from whatsapp_contatos where whatsapp = '5521900000019'`);
    await c.end();
  });
  beforeEach(async () => {
    await zerar(c);
    falso.avisar.mockClear();
    falso.criar.mockReset();
    falso.enviados.length = 0;
    await c.query(`delete from degustacoes where whatsapp = '5521900000019'`);
    contato = (
      await c.query(`insert into whatsapp_contatos (whatsapp, nome, etapa, ultima_entrada_em) values ('5521900000019', 'Inove Teste', 'conversando', now()) returning id`)
    ).rows[0].id;
  });

  const conversar = async (observacao: string) => {
    const { responder } = await import("@/lib/whatsapp/vendedor");
    const { lerConfigWhatsapp } = await import("@/lib/whatsapp/processar");
    falso.criar
      .mockResolvedValueOnce({
        model: "claude-opus-5-5", usage: uso, stop_reason: "tool_use",
        content: [{ type: "tool_use", id: "t1", name: "anotar_degustacao", input: { endereco: "Rua A, 10", cidade: "Angra dos Reis", observacao } }],
      })
      .mockResolvedValueOnce({ model: "claude-opus-5-5", usage: uso, stop_reason: "end_turn", content: [{ type: "text", text: "Entraremos em contato" }] });
    const ct = (await c.query(`select * from whatsapp_contatos where id = $1`, [contato])).rows[0];
    return responder(ct, [{ id: "1", direcao: "entrada", autor: "cliente", texto: "quero provar", tipo: "text", criado_em: new Date().toISOString(), pendente: true } as never], await lerConfigWhatsapp());
  };
  const lista = async () => (await c.query(`select id, data::text, periodo, status, observacoes from degustacoes where contato_id = $1`, [contato])).rows;

  it("anota sem dia, avisa a equipe uma vez e não repete", async () => {
    await conversar("");
    await conversar("prefere sábado à tarde");
    expect(await lista()).toMatchObject([{ data: null, periodo: null, status: "pedida", observacoes: "prefere sábado à tarde" }]);
    expect(falso.avisar).toHaveBeenCalledTimes(1);
    const ferramenta = falso.criar.mock.calls[0][0].tools.find((t: { name: string }) => t.name === "anotar_degustacao");
    expect(Object.keys(ferramenta.input_schema.properties)).toEqual(["endereco", "cidade", "observacao"]);
  });

  it("só agenda e avisa o cliente quando a equipe escolhe o dia", async () => {
    await conversar("");
    const { mudarDegustacao } = await import("@/app/(app)/whatsapp/acoes");
    const [{ id }] = await lista();
    const mandar = (campos: Record<string, string>) => {
      const d = new FormData();
      for (const [k, v] of Object.entries({ id, status: "confirmada", ...campos })) d.set(k, v);
      return mudarDegustacao(d);
    };
    await mandar({});
    expect((await lista())[0].status).toBe("pedida");
    expect(falso.enviados).toEqual([]);
    const dia = somarDias(hojeSP(), 3);
    await mandar({ data: dia, periodo: "tarde", hora: "15h" });
    expect((await lista())[0]).toMatchObject({ status: "confirmada", data: dia, periodo: "tarde" });
    expect(falso.enviados[0]).toContain(`${dia.slice(8)}/${dia.slice(5, 7)} às 15h`);
  });

  it("dor marcada no formulário chega ao vendedor, e a regra é diagnosticar antes do preço", async () => {
    const lead = (
      await c.query(
        `insert into leads_atacado (nome, whatsapp, pontuacao, temperatura, rota, respostas) values ('Inove Teste', '5521900000019', 60, 'quente', 'whatsapp', '{"loja":"funcionando","problemas":["atraso","falta"]}') returning id`,
      )
    ).rows[0].id;
    await c.query(`update whatsapp_contatos set lead_atacado_id = $2 where id = $1`, [contato, lead]);
    await conversar("");
    const pedido = falso.criar.mock.calls[0][0];
    expect(pedido.messages.findLast((m: { role: string }) => m.role === "system").content).toContain("Dor com fornecedor: Entrega atrasa e a loja fica sem produto, Falta sabor");
    expect(pedido.system[0].text).toContain("primeiro a dor, depois o preço");
    expect((await c.query(`select status from leads_atacado where id = $1`, [lead])).rows[0].status).toBe("degustacao");
    await c.query(`delete from leads_atacado where id = $1`, [lead]);
  });
});
