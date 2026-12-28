import type pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { proximoDiaComEntrega } from "@/lib/regras/funcionamento";
import { hojeSP, somarDias } from "@/lib/regras/horario";
import { TABELAS_DE_PRECO } from "@/lib/regras/preco-regiao";
import { URL, conectar, criarUsuario, zerar } from "./ajuda";

const mapa = vi.hoisted(() => ({ km: 85 as number | null, usuario: "" }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ host: "teste" }) }));
vi.mock("next/server", () => ({ after: () => {} }));
vi.mock("@/lib/push", () => ({ avisarEquipe: async () => {} }));
vi.mock("@/lib/rota", () => ({ distanciaAteCliente: async () => mapa.km }));
vi.mock("@/lib/sessao", () => ({ exigirEquipe: async () => ({ id: mapa.usuario, perfil: "dono" }), exigirUsuario: async () => ({ id: mapa.usuario, perfil: "dono" }) }));

describe.skipIf(!URL)("preço de Angra e Paraty nos pedidos", () => {
  let c: pg.Client;
  let flocos: string;
  let acai: string;
  let acoes: typeof import("@/app/pedir/acoes");
  let equipe: typeof import("@/app/(app)/pedidos/acoes");
  let tabelaDoCliente: typeof import("@/lib/whatsapp/preco-da-regiao").tabelaDoCliente;
  const dia = proximoDiaComEntrega(somarDias(hojeSP(), 1));
  const ZAP = "5524900000055";

  beforeAll(async () => {
    process.env.DATABASE_URL = URL;
    c = await conectar();
    const um = async (linha: string) => (await c.query(`select id from v_produtos where ativo and linha = $1 and tamanho_litros = 10 order by sabor limit 1`, [linha])).rows[0].id;
    flocos = await um("Sorvete tradicional");
    acai = await um("Açaí tradicional");
    mapa.usuario = await criarUsuario(c, "dono@startop.test", "dono");
    acoes = await import("@/app/pedir/acoes");
    equipe = await import("@/app/(app)/pedidos/acoes");
    ({ tabelaDoCliente } = await import("@/lib/whatsapp/preco-da-regiao"));
  });
  afterAll(() => c.end());
  beforeEach(async () => {
    await zerar(c);
    mapa.km = 85;
  });

  type Pedido = Parameters<typeof acoes.enviarPedidoCatalogo>[0];
  const pedir = (p: Partial<Pedido> = {}) =>
    acoes.enviarPedidoCatalogo({
      whatsapp: "24900000055", loja: "Loja", responsavel: "Ana", logradouro: "Rua A", numero: "1", bairro: "Frade", cidade: "Angra dos Reis", uf: "RJ", tipo: "entrega",
      forma_pagamento: "pix", data: dia, itens: [{ produto_id: flocos, quantidade: 10 }], inicio: Date.now() - 60_000, ...p,
    });
  const ler = async () =>
    (await c.query(`select id, codigo_acompanhamento as codigo, subtotal_centavos::int as subtotal, observacoes,
                           (select sum(desconto_centavos)::int from itens_pedido where pedido_id = pedidos.id) as desconto_caixas from pedidos`)).rows[0];
  const idade = (quando: string) => c.query(`update pedidos set criado_em = $1`, [quando]);

  it("cobra R$ 90 com R$ 4 a menos em 10 caixas, e avisa a equipe quem recebe", async () => {
    expect(await pedir({ preco_regiao: "angra_paraty" })).toMatchObject({ ok: true });
    const p = await ler();
    expect(p).toMatchObject({ subtotal: 90000, desconto_caixas: 4000 });
    expect(p.observacoes).toContain(TABELAS_DE_PRECO.angra_paraty.nota);
    expect(p.observacoes).toContain("Quem vai receber: Ana · ");
  });

  it("açaí: R$ 100 com R$ 3 a menos em 10 caixas", async () => {
    await pedir({ itens: [{ produto_id: acai, quantidade: 10 }] });
    expect(await ler()).toMatchObject({ subtotal: 100000, desconto_caixas: 3000 });
  });

  it("até 74 km, em outra cidade ou na retirada, vale a tabela normal", async () => {
    mapa.km = 74;
    await pedir();
    expect((await ler()).subtotal).toBe(70000);
    await zerar(c);
    mapa.km = 85;
    await pedir({ cidade: "Rio de Janeiro", bairro: "Bangu" });
    expect((await ler()).subtotal).toBe(70000);
    await zerar(c);
    await pedir({ tipo: "retirada" });
    expect((await ler()).subtotal).toBe(70000);
  });

  it("se a tela mostrava o preço normal, não grava: pede para conferir o total novo", async () => {
    for (const preco_regiao of [null, false, "paracambi" as const]) expect(await pedir({ preco_regiao })).toMatchObject({ ok: false, preco_regiao: "angra_paraty" });
    expect(await ler()).toBeUndefined();
  });

  it("alterar mantém a tabela da região; pedido de antes da regra fica com o preço antigo", async () => {
    await pedir();
    const { codigo } = await ler();
    const alterar = () => acoes.alterarPedidoCatalogo({ codigo, tipo: "entrega", forma_pagamento: "pix", data: dia, itens: [{ produto_id: flocos, quantidade: 11 }] });
    await idade("2027-01-05T12:00:00Z");
    expect(await alterar()).toMatchObject({ ok: true });
    const p = await ler();
    expect(p).toMatchObject({ subtotal: 99000, desconto_caixas: 4400 });
    expect(p.observacoes.split(TABELAS_DE_PRECO.angra_paraty.nota)).toHaveLength(2);
    await idade("2026-12-26T12:00:00Z");
    expect(await alterar()).toMatchObject({ ok: true });
    expect(await ler()).toMatchObject({ subtotal: 77000, desconto_caixas: 0 });
  });

  it("pedido lançado pela equipe segue a mesma regra", async () => {
    const cliente = (await c.query(`insert into clientes (nome_loja, whatsapp, cidade, bairro, distancia_km) values ('Loja', $1, 'Angra dos Reis', 'Praia Grande', 90.2) returning id`, [ZAP])).rows[0].id;
    const salvar = (id?: string) =>
      equipe.salvarPedido({
        id, cliente_id: cliente, tipo: "entrega", data_agendada: dia, hora_agendada: null, forma_pagamento: "pix", taxa_entrega_centavos: null, observacoes: "",
        itens: [{ produto_id: flocos, quantidade: 10 }], confirmar: false, liberar_minimo: true, forcar_estoque: false, origem_venda: "recorrente",
      });
    const r = await salvar();
    if (!r.ok) throw new Error(r.erro);
    expect(await ler()).toMatchObject({ subtotal: 90000, desconto_caixas: 4000 });
    await idade("2026-12-26T12:00:00Z");
    expect(await salvar(r.id)).toMatchObject({ ok: true });
    expect((await ler()).subtotal).toBe(70000);
  });

  it("Paracambi: R$ 84 com R$ 2 a menos em 10 caixas, com dia escolhido; alterar mantém a tabela", async () => {
    mapa.km = null; // não depende do mapa
    const paracambi = { cidade: "Paracambi", bairro: "Guarajuba" };
    expect(await pedir({ ...paracambi, preco_regiao: null })).toMatchObject({ ok: false, preco_regiao: "paracambi" });
    expect(await pedir({ ...paracambi, preco_regiao: "paracambi" })).toMatchObject({ ok: true });
    const p = await ler();
    expect(p).toMatchObject({ subtotal: 84000, desconto_caixas: 2000 });
    expect(p.observacoes).toContain(TABELAS_DE_PRECO.paracambi.nota);
    expect(p.observacoes).toContain("Quem vai receber: Ana · ");
    expect(p.observacoes).not.toContain("Dia a combinar");
    await idade("2027-01-05T12:00:00Z");
    expect(await acoes.alterarPedidoCatalogo({ codigo: p.codigo, tipo: "entrega", forma_pagamento: "pix", data: dia, itens: [{ produto_id: acai, quantidade: 10 }] })).toMatchObject({ ok: true });
    const depois = await ler();
    expect(depois).toMatchObject({ subtotal: 98000, desconto_caixas: 2000 });
    expect(depois.observacoes.split(TABELAS_DE_PRECO.paracambi.nota)).toHaveLength(2);
  });

  it("robô usa a tabela de Paracambi pela cidade ou pelo cadastro, e a normal em Seropédica", async () => {
    mapa.km = null;
    const dito = (cidade: string) => tabelaDoCliente(ZAP, { cidade, bairro: "", cep: "" });
    expect(await dito("Paracambi")).toBe("paracambi");
    expect(await dito("Japeri")).toBe("paracambi");
    expect(await dito("Seropédica")).toBe("normal");
    await c.query(`insert into clientes (nome_loja, whatsapp, cidade) values ('L', $1, 'Paracambi')`, [ZAP]);
    expect(await dito("")).toBe("paracambi");
  });

  it("robô escolhe a tabela pelo cadastro, depois pelo que o cliente disse", async () => {
    const dito = (cidade: string, bairro = "", cep = "") => tabelaDoCliente(ZAP, { cidade, bairro, cep });
    expect(await dito("")).toBe("normal");
    expect(await dito("Mangaratiba", "Muriqui")).toBe("normal");
    expect(await dito("Paraty")).toBe("angra_paraty");
    expect(await dito("Angra dos Reis")).toBe("falta_endereco");
    expect(await dito("Angra dos Reis", "Frade")).toBe("angra_paraty");
    mapa.km = 66;
    expect(await dito("Angra dos Reis", "Jacuecanga")).toBe("normal");
    await c.query(`insert into clientes (nome_loja, whatsapp, cidade, distancia_km) values ('L', $1, 'Angra dos Reis', 85.4)`, [ZAP]);
    expect(await dito("Angra dos Reis")).toBe("angra_paraty");
  });
});
