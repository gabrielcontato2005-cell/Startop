import type pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { proximoDiaComEntrega } from "@/lib/regras/funcionamento";
import { hojeSP, somarDias } from "@/lib/regras/horario";
import { codigoDoProduto } from "@/lib/regras/pedido-do-robo";
import { DIA_A_COMBINAR } from "@/lib/regras/rota-semanal";
import { URL, conectar, zerar } from "./ajuda";

const falso = vi.hoisted(() => ({ avisar: vi.fn(async () => {}) }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/push", () => ({ avisarEquipe: falso.avisar }));
vi.mock("@/lib/rota", () => ({ distanciaAteCliente: async () => 60 }));

const ZAP = "5524900000044";

describe.skipIf(!URL)("robô faz o pedido pela conversa", () => {
  let c: pg.Client;
  let produto: string;
  let contato: string;
  let fazerPedido: typeof import("@/lib/whatsapp/pedido-do-robo").fazerPedido;
  const amanha = proximoDiaComEntrega(somarDias(hojeSP(), 1));

  beforeAll(async () => {
    process.env.DATABASE_URL = URL;
    c = await conectar();
    produto = (await c.query(`select id from v_produtos where ativo and categoria = 'acai' and tamanho_litros = 10 limit 1`)).rows[0].id;
    ({ fazerPedido } = await import("@/lib/whatsapp/pedido-do-robo"));
  });
  const limpar = () => c.query(`delete from whatsapp_contatos where whatsapp in ($1, '5500000000000')`, [ZAP]);
  afterAll(async () => {
    await limpar();
    await c.end();
  });
  beforeEach(async () => {
    await zerar(c);
    await limpar();
    falso.avisar.mockClear();
    contato = (await c.query(`insert into whatsapp_contatos (whatsapp, nome, etapa) values ($1, 'Leo', 'negociando') returning id`, [ZAP])).rows[0].id;
  });

  type Parte = Partial<Parameters<typeof fazerPedido>[0]>;
  const chamar = (p: Parte = {}, whatsapp = ZAP) =>
    fazerPedido(
      {
        itens: [{ codigo: codigoDoProduto(produto), quantidade: 4 }], tipo: "entrega", pagamento: "pix", loja: "Loja do Leo", logradouro: "Rua A", numero: "10",
        bairro: "Frade", cidade: "Angra dos Reis", cep: "", data: "", observacao: "", cliente_confirmou: false, ...p,
      },
      { id: contato, whatsapp, nome: "Leo", nome_perfil: null, loja: null, lead_atacado_id: null },
      "https://s.app",
    );
  const dizer = (texto: string) =>
    c.query(`insert into whatsapp_mensagens (contato_id, direcao, autor, tipo, texto, respondida) values ($1, 'saida', 'robo', 'text', $2, true)`, [contato, texto]);
  const pedidos = async () => (await c.query(`select p.numero, p.status, p.canal, p.total_centavos::int as total, p.total_caixas, p.observacoes, k.whatsapp, k.nome_loja from pedidos p join clientes k on k.id = p.cliente_id`)).rows;
  const clientes = async () => (await c.query(`select count(*)::int n from clientes where whatsapp = $1`, [ZAP])).rows[0].n;

  it("mostra o resumo sem gravar, só grava depois que o cliente viu o total, e não repete", async () => {
    const r1 = await chamar();
    expect(r1).toMatchObject({ fez: false, texto: expect.stringContaining("ainda NÃO gravado") });
    const total = /TOTAL: (.+)/.exec(r1.texto)![1];

    // o robô diz que confirmou, mas o cliente nunca viu o total: não grava nada, nem cadastro
    expect((await chamar({ cliente_confirmou: true })).fez).toBe(false);
    expect(await pedidos()).toEqual([]);
    expect(await clientes()).toBe(0);

    await dizer(`4 caixas, total *${total}*. Posso fazer o pedido?`);
    // mudou a quantidade depois do resumo: o total é outro, mostra de novo
    expect((await chamar({ cliente_confirmou: true, itens: [{ codigo: codigoDoProduto(produto), quantidade: 5 }] })).texto).toContain("ainda NÃO gravado");

    const r2 = await chamar({ cliente_confirmou: true });
    expect(r2.fez).toBe(true);
    const [p] = await pedidos();
    expect(p).toMatchObject({ status: "novo", canal: "catalogo", total_caixas: 4, whatsapp: ZAP, nome_loja: "Loja do Leo" });
    expect(p.observacoes).toContain("feito pelo robô");
    expect(p.observacoes).toContain(DIA_A_COMBINAR);
    expect(r2.texto).toContain(`nº ${p.numero}`);
    expect(r2.texto).toContain("https://s.app/pedir/p/");
    expect(falso.avisar).toHaveBeenCalledTimes(1);
    expect((await c.query(`select etapa from whatsapp_contatos where id = $1`, [contato])).rows[0].etapa).toBe("fechou");

    const r3 = await chamar({ cliente_confirmou: true });
    expect(r3).toMatchObject({ fez: false, texto: expect.stringContaining(`já tem o pedido nº ${p.numero}`) });
    expect(await pedidos()).toHaveLength(1);
  });

  it("pede o que falta e recusa produto que não existe", async () => {
    expect((await chamar({ logradouro: "" })).texto).toContain("Falta o endereço");
    expect((await chamar({ cidade: "Itaguaí", bairro: "Centro" })).texto).toContain("Falta o dia");
    expect((await chamar({ cidade: "Itaguaí", bairro: "Centro", data: hojeSP() })).texto).toContain("1 dia de antecedência");
    expect((await chamar({ cidade: "Itaguaí", bairro: "Centro", data: amanha })).texto).toContain("TOTAL");
    expect((await chamar({ itens: [{ codigo: "zzzzzz", quantidade: 1 }] })).texto).toContain("Não achei o produto");
    expect(await pedidos()).toEqual([]);
  });

  it("cliente cadastrado usa o endereço do cadastro", async () => {
    await c.query(`insert into clientes (nome_loja, whatsapp, logradouro, numero, bairro, cidade, distancia_km) values ('Loja do Leo', $1, 'Rua do Cadastro', '7', 'Japuíba', 'Angra dos Reis', 60)`, [ZAP]);
    expect((await chamar({ logradouro: "", numero: "", bairro: "", cidade: "" })).texto).toContain("Rua do Cadastro, 7, Japuíba");
  });

  it("no simulador nada entra no sistema", async () => {
    const total = /TOTAL: (.+)/.exec((await chamar({}, "5500000000000")).texto)![1];
    await dizer(`Total ${total}`);
    expect((await chamar({ cliente_confirmou: true }, "5500000000000")).texto).toContain("SIMULAÇÃO");
    expect(await pedidos()).toEqual([]);
  });
});
