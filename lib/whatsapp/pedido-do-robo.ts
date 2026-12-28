import "server-only";
import type Anthropic from "@anthropic-ai/sdk";
import { NUMERO_SIMULACAO } from "@/app/(app)/whatsapp/simular/numero";
import { consultar, consultarUm } from "@/lib/db";
import { lerCatalogo, lerConfig } from "@/lib/dados";
import { avisarPedidoNovo, criarPedidoCatalogo, ErroDoCliente, type DadosPedidoCatalogo, type ResumoPedido } from "@/lib/pedido-catalogo";
import { formatarReais } from "@/lib/regras/dinheiro";
import { foraDoRaio } from "@/lib/regras/entrega";
import { formatarData } from "@/lib/regras/horario";
import { codigoDoProduto, totalFoiMostrado } from "@/lib/regras/pedido-do-robo";
import { TABELAS_DE_PRECO } from "@/lib/regras/preco-regiao";
import { semDataNoPedido } from "@/lib/regras/rota-semanal";
import { vigiarRotas } from "@/lib/rotas-regiao";

// O robô lança no sistema o pedido que o cliente fechou na conversa (pedido do dono, 27/12/2026).
// Entra como "novo", igual ao do catálogo: a equipe confere e confirma. Duas travas ficam aqui, não só no prompt:
// o cliente precisa ter visto o total calculado pelo sistema, e pedido aberto recente não é repetido.

export const FAZER_PEDIDO: Anthropic.Beta.BetaTool = {
  name: "fazer_pedido",
  description:
    "Faz o pedido do cliente no sistema, quando ele fecha pela conversa. São 2 passos. 1º: com cliente_confirmou false, calcula os itens, a taxa e o total sem gravar nada; mostre esse resumo ao cliente e peça para ele confirmar. 2º: depois que o cliente responder que sim ao resumo, chame de novo com os mesmos dados e cliente_confirmou true, e o pedido entra no sistema. Pegue o código de cada produto em ver_catalogo. Nunca adivinhe sabor, tamanho, quantidade, endereço nem pagamento: pergunte o que faltar.",
  input_schema: {
    type: "object",
    properties: {
      itens: {
        type: "array",
        items: {
          type: "object",
          properties: {
            codigo: { type: "string", description: "Código do produto em ver_catalogo, sem os colchetes" },
            quantidade: { type: "integer", description: "Número de caixas" },
          },
          required: ["codigo", "quantidade"],
          additionalProperties: false,
        },
      },
      tipo: { type: "string", enum: ["entrega", "retirada"] },
      pagamento: { type: "string", enum: ["pix", "dinheiro", "cartao_credito"] },
      loja: { type: "string", description: "Nome da loja; se não tiver loja, o nome da pessoa" },
      logradouro: { type: "string", description: "Rua da entrega. Vazio na retirada, ou se o cliente já é cadastrado e a entrega é no endereço de sempre" },
      numero: { type: "string", description: "Número, ou s/n" },
      bairro: { type: "string" },
      cidade: { type: "string" },
      cep: { type: "string", description: "CEP, ou vazio" },
      data: { type: "string", description: "Dia que o cliente prefere, no formato AAAA-MM-DD. Vazio na entrega onde não se fala dia (todos os lugares menos Itaguaí, Seropédica e Zona Oeste)" },
      observacao: { type: "string", description: "Ponto de referência ou algo que a equipe precisa saber, ou vazio" },
      cliente_confirmou: { type: "boolean", description: "true só quando o cliente já viu o resumo com o total e respondeu que pode fazer o pedido" },
    },
    required: ["itens", "tipo", "pagamento", "loja", "logradouro", "numero", "bairro", "cidade", "cep", "data", "observacao", "cliente_confirmou"],
    additionalProperties: false,
  },
  strict: true,
};

type Entrada = {
  itens: { codigo: string; quantidade: number }[];
  tipo: "entrega" | "retirada";
  pagamento: "pix" | "dinheiro" | "cartao_credito";
  loja: string;
  logradouro: string;
  numero: string;
  bairro: string;
  cidade: string;
  cep: string;
  data: string;
  observacao: string;
  cliente_confirmou: boolean;
};

type Quem = { id: string; whatsapp: string; nome: string | null; nome_perfil: string | null; loja: string | null; lead_atacado_id: string | null };

const PAGAMENTO = { pix: "Pix", dinheiro: "dinheiro", cartao_credito: "cartão" } as const;
const curto = (t: string | null | undefined, n: number) => (t ?? "").trim().slice(0, n);

/** Sai da transação sem gravar: era só para calcular. */
class SoResumo extends Error {}

/** Devolve o texto que o robô lê. `fez` = o pedido entrou no sistema agora. */
export async function fazerPedido(entrada: Entrada, c: Quem, site: string): Promise<{ texto: string; fez: boolean }> {
  const nao = (texto: string) => ({ texto, fez: false });
  const simulacao = c.whatsapp === NUMERO_SIMULACAO;

  const catalogo = (await lerCatalogo(true)).filter((p) => p.categoria !== "outros");
  const caixas = new Map<string, number>();
  for (const i of entrada.itens ?? []) {
    const achados = catalogo.filter((p) => codigoDoProduto(p.id) === curto(i.codigo, 20).replace(/[[\]]/g, "").toLowerCase());
    if (achados.length !== 1) return nao(`Não achei o produto de código "${curto(i.codigo, 20)}". Veja os códigos em ver_catalogo.`);
    if (!Number.isInteger(i.quantidade) || i.quantidade < 1 || i.quantidade > 500) return nao("Quantidade inválida: confirme com o cliente quantas caixas ele quer.");
    caixas.set(achados[0].id, (caixas.get(achados[0].id) ?? 0) + i.quantidade);
  }
  if (!caixas.size) return nao("Falta dizer os sabores e as quantidades.");

  const dados: DadosPedidoCatalogo = {
    whatsapp: simulacao ? "5521900000000" : c.whatsapp,
    loja: curto(entrada.loja, 80) || curto(c.loja ?? c.nome ?? c.nome_perfil, 80) || "Cliente do WhatsApp",
    responsavel: curto(c.nome ?? c.nome_perfil, 80),
    cep: curto(entrada.cep, 12),
    logradouro: curto(entrada.logradouro, 120),
    numero: curto(entrada.numero, 20),
    bairro: curto(entrada.bairro, 80),
    cidade: curto(entrada.cidade, 80),
    uf: "RJ",
    tipo: entrada.tipo,
    forma_pagamento: entrada.pagamento,
    data: curto(entrada.data, 10),
    observacoes: curto(entrada.observacao, 400),
    itens: [...caixas].map(([produto_id, quantidade]) => ({ produto_id, quantidade })),
  };
  // cliente cadastrado que pediu "no endereço de sempre"
  if (dados.tipo === "entrega" && !dados.logradouro) {
    const e = await consultarUm<{ cep: string | null; logradouro: string | null; numero: string | null; bairro: string | null; cidade: string | null }>(
      `select cep, logradouro, numero, bairro, cidade from clientes where whatsapp = $1 and not loja_propria and not consumidor_final limit 1`,
      [dados.whatsapp],
    );
    if (e?.logradouro) Object.assign(dados, { cep: e.cep ?? "", logradouro: e.logradouro, numero: e.numero || "s/n", bairro: e.bairro ?? "", cidade: e.cidade ?? "" });
  }
  if (dados.tipo === "entrega" && (!dados.logradouro || !dados.numero || !dados.bairro || !dados.cidade)) {
    return nao("Falta o endereço da entrega: peça a rua, o número, o bairro e a cidade.");
  }
  const semData = dados.tipo === "entrega" && semDataNoPedido(dados);
  if (!semData && !dados.data) return nao(`Falta o dia que o cliente prefere para a ${dados.tipo}: pergunte (de amanhã em diante; na entrega, a equipe confirma o dia da rota).`);

  const cfg = await lerConfig();
  let resumo: ResumoPedido | null = null;
  try {
    const conferirRotas = await vigiarRotas();
    const p = await criarPedidoCatalogo(dados, {
      origem: { utm_source: "whatsapp", utm_medium: "vendedor_ia" },
      nota: "🤖 Pedido feito pelo robô na conversa do WhatsApp, com o sim do cliente.",
      antesDeGravar: async (q, clienteId, r) => {
        resumo = r;
        const [aberto] = await q<{ numero: number; codigo: string | null; total: number }>(
          `select numero, codigo_acompanhamento as codigo, total_centavos as total from pedidos
            where cliente_id = $1 and status = 'novo' and criado_em > now() - interval '48 hours' order by criado_em desc limit 1`,
          [clienteId],
        );
        if (aberto) {
          throw new ErroDoCliente(
            `Este cliente já tem o pedido nº ${aberto.numero} (${formatarReais(aberto.total)}) no sistema, esperando a equipe confirmar. Não faça outro. Diga que o pedido já está registrado.${
              aberto.codigo ? ` Se ele quiser mudar algo, mande ${site}/pedir?editar=${aberto.codigo}` : ""
            } Se for mesmo um segundo pedido, separado, chame a equipe.`,
          );
        }
        if (r.distancia_km != null && foraDoRaio(r.distancia_km, cfg)) throw new ErroDoCliente("Endereço fora da área de entrega. Ofereça a retirada ou chame a equipe.");
        if (!entrada.cliente_confirmou) throw new SoResumo();
        const ditas = await q<{ texto: string | null }>(
          `select texto from whatsapp_mensagens where contato_id = $1 and direcao = 'saida' and tipo <> 'nota' and criado_em > now() - interval '7 days'
            order by criado_em desc limit 12`,
          [c.id],
        );
        if (!totalFoiMostrado(r.total_centavos, ditas.map((m) => m.texto))) throw new SoResumo();
        if (simulacao) throw new ErroDoCliente("SIMULAÇÃO: o pedido seria gravado agora, mas aqui nada entra no sistema. Responda como se o pedido nº 0000 tivesse sido feito.");
      },
    });
    await consultar(`update whatsapp_contatos set etapa = 'fechou' where id = $1`, [c.id]);
    if (c.lead_atacado_id) await consultar(`update leads_atacado set status = 'fechado' where id = $1`, [c.lead_atacado_id]);
    await avisarPedidoNovo(p, dados, true).catch((e) => console.error("aviso pedido robô", e));
    await conferirRotas().catch((e) => console.error("aviso rota", e));
    return {
      fez: true,
      texto: `PEDIDO FEITO: nº ${p.numero}, total ${formatarReais(p.resumo.total_centavos)}. Diga ao cliente o número, que a equipe vai conferir o estoque e confirmar com ele por aqui${
        dados.tipo === "entrega" ? (p.semData ? ", que estamos juntando os pedidos da região para montar a rota o mais rápido possível e que a equipe avisa o dia com 1 dia de antecedência (não fale data)" : ` e confirmar o dia da rota (ele pediu ${formatarData(dados.data)})`) : ""
      }, e mande o link de acompanhamento: ${site}/pedir/p/${p.codigo}`,
    };
  } catch (e) {
    if (e instanceof ErroDoCliente) return nao(e.message);
    if (!(e instanceof SoResumo) || !resumo) throw e;
  }

  const r: ResumoPedido = resumo;
  const nome = new Map(catalogo.map((p) => [p.id, `${p.linha} ${p.sabor}${p.tamanho_litros ? ` ${p.tamanho_litros} L` : ""}`]));
  return nao(
    [
      "RESUMO (ainda NÃO gravado). Mostre ao cliente em 1 mensagem curta, com o total exatamente assim, e termine com: Posso lançar seu pedido em nosso sistema?",
      ...[...caixas].map(([id, n]) => `- ${n}x ${nome.get(id)}`),
      r.desconto_centavos > 0 ? `Desconto: ${formatarReais(r.desconto_centavos)}` : "",
      dados.tipo === "entrega"
        ? `Entrega em ${[dados.logradouro, dados.numero, dados.bairro, dados.cidade].filter(Boolean).join(", ")}: ${r.distancia_km == null ? "taxa a confirmar pela equipe (não está no total)" : r.taxa_entrega_centavos > 0 ? formatarReais(r.taxa_entrega_centavos) : "sem taxa"}`
        : `Retirada na loja em ${formatarData(dados.data)}`,
      dados.tipo === "entrega" ? (semData ? "Dia da entrega: a combinar com a equipe" : `Dia preferido: ${formatarData(dados.data)} (a equipe confirma)`) : "",
      `Pagamento na ${dados.tipo}: ${PAGAMENTO[dados.forma_pagamento]}${r.acrescimo_cartao_centavos > 0 ? ` (acréscimo de ${formatarReais(r.acrescimo_cartao_centavos)} já no total)` : ""}`,
      r.preco_regiao ? `Os preços já são os da tabela de ${TABELAS_DE_PRECO[r.preco_regiao].nome}.` : "",
      `TOTAL: ${formatarReais(r.total_centavos)}`,
    ]
      .filter(Boolean)
      .join("\n"),
  );
}
