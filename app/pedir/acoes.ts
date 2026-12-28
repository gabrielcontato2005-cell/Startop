"use server";

import { createHash } from "node:crypto";
import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { after } from "next/server";
import { z } from "zod";
import { consultarUm, emTransacao } from "@/lib/db";
import { lerCatalogo, lerConfig, lerRegras } from "@/lib/dados";
import { ehCodigo, mensagemPedidoCatalogo } from "@/lib/regras/catalogo";
import { motivoSemEntrega, proximoDiaComEntrega } from "@/lib/regras/funcionamento";
import { hojeSP, somarDias } from "@/lib/regras/horario";
import { avisarEquipe } from "@/lib/push";
import { NOTA_DIA_A_COMBINAR, semDataNoPedido } from "@/lib/regras/rota-semanal";
import { avisarPedidoNovo, criarPedidoCatalogo, dataExiste, ErroDoCliente, lojaDe, notaPrimeiroPedido, PrecoDaRegiaoNaoVisto, semEntrega, temDireitoPrimeiroPedido } from "@/lib/pedido-catalogo";
import { resumoJuntando, rotaDoPedido, vigiarRotas } from "@/lib/rotas-regiao";
import { distanciaAteCliente } from "@/lib/rota";
import { foraDoRaio, pedidoMinimo, taxaAbaixoDoMinimo, taxaEntregaSugerida } from "@/lib/regras/entrega";
import { lerOrigem } from "@/lib/regras/lead";
import { calcularPedido } from "@/lib/regras/pedido";
import { aplicarTabela, REGIOES_DE_PRECO, regiaoDePreco, tabelaDaEntregaComCadastro, tabelaDoPedido, TABELAS_DE_PRECO, type RegiaoDePreco } from "@/lib/regras/preco-regiao";
import { formatarWhatsapp, normalizarWhatsapp } from "@/lib/regras/telefone";
import { descontoPrimeiroPedido, PRIMEIRO_PEDIDO } from "@/lib/regras/primeiro-pedido";

const Entrada = z.object({
  whatsapp: z.string().trim().min(8, "Informe o WhatsApp com DDD.").max(30),
  loja: z.string().trim().min(2, "Diga o nome da loja.").max(80),
  responsavel: z.string().trim().max(80).optional().default(""),
  cep: z.string().trim().max(12).optional().default(""),
  logradouro: z.string().trim().max(120).optional().default(""),
  numero: z.string().trim().max(20).optional().default(""),
  bairro: z.string().trim().max(80).optional().default(""),
  cidade: z.string().trim().max(80).optional().default(""),
  uf: z.string().trim().max(2).optional().default(""),
  tipo: z.enum(["entrega", "retirada"]),
  forma_pagamento: z.enum(["pix", "dinheiro", "cartao_credito"]),
  data: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Escolha o dia.").refine(dataExiste, "Escolha o dia."),
  observacoes: z.string().trim().max(500).optional().default(""),
  itens: z.array(z.object({ produto_id: z.uuid(), quantidade: z.number().int().min(0).max(500) })).max(100),
  busca: z.string().max(2000).optional().default(""),
  /** tabela da região que a tela mostrava (null = preço normal); true/false e "paracambi" são de tela aberta com uma versão antiga (Paracambi voltou ao preço normal em 28/12/2026) */
  preco_regiao: z
    .union([z.enum(REGIOES_DE_PRECO), z.literal("paracambi"), z.boolean()])
    .nullish()
    .transform((v): RegiaoDePreco | null | undefined => (v === true ? "angra_paraty" : v === false || v === "paracambi" ? null : v)),
  inicio: z.number().int().nonnegative(),
  armadilha: z.string().optional().default(""),
});

export type EntradaPedidoCatalogo = z.input<typeof Entrada>;
export type ResultadoPedidoCatalogo =
  | { ok: true; codigo: string; numero: number; mensagem: string }
  | { ok: false; erro: string; /** a tela passa para o preço desta região */ preco_regiao?: RegiaoDePreco };

const MAX_POR_HORA = 6;

/** Pedido feito pelo próprio cliente no catálogo. Entra como "novo": a equipe confere e confirma no sistema. */
export async function enviarPedidoCatalogo(entrada: EntradaPedidoCatalogo): Promise<ResultadoPedidoCatalogo> {
  const v = Entrada.safeParse(entrada);
  if (!v.success) return { ok: false, erro: v.error.issues[0]?.message ?? "Confira os dados e tente de novo." };
  const d = v.data;

  // robô: campo escondido preenchido ou pedido feito em menos de 5 segundos
  if (d.armadilha || Date.now() - d.inicio < 5000) return { ok: false, erro: "Não deu para enviar agora. Tente de novo em instantes." };

  const h = await headers();
  const ip = h.get("x-forwarded-for")?.split(",")[0]?.trim() || h.get("x-real-ip") || null;
  const ipHash = ip ? createHash("sha256").update(`${process.env.LEADS_SAL ?? "apice"}:${ip}`).digest("hex") : null;
  if (ipHash) {
    const recentes = await consultarUm<{ n: number }>(
      `select count(*)::int as n from pedidos where ip_hash = $1 and criado_em > now() - interval '1 hour'`,
      [ipHash],
    );
    if ((recentes?.n ?? 0) >= MAX_POR_HORA) return { ok: false, erro: "Recebemos vários pedidos daqui. Chame a gente no WhatsApp." };
  }

  try {
    const conferirRotas = await vigiarRotas();
    // confere antes de tudo e grava (preço, taxa, 1º pedido e dia ficam em lib/pedido-catalogo)
    const r = await criarPedidoCatalogo(d, {
      origem: lerOrigem(d.busca),
      ipHash,
      viuPrecoRegiao: d.preco_regiao,
      // rota longa: o entregador liga para quem vai receber
      nota: d.tipo === "entrega" && d.responsavel && regiaoDePreco(d) ? `👤 Quem vai receber: ${d.responsavel} · ${formatarWhatsapp(normalizarWhatsapp(d.whatsapp) ?? d.whatsapp)}` : "",
    });
    const base = `${h.get("x-forwarded-proto") ?? "https"}://${h.get("host") ?? ""}`;
    const mensagem = mensagemPedidoCatalogo({
      numero: r.numero,
      loja: d.loja,
      itens: r.nomes,
      tipo: d.tipo,
      data: r.semData ? null : d.data,
      pagamento: d.forma_pagamento,
      total_centavos: r.resumo.total_centavos,
      link: `${base}/pedir/p/${r.codigo}`,
    });
    revalidatePath("/pedidos");
    revalidatePath("/");
    after(async () => {
      await avisarPedidoNovo(r, d);
      await conferirRotas();
    });
    return { ok: true, codigo: r.codigo, numero: r.numero, mensagem };
  } catch (e) {
    if (e instanceof PrecoDaRegiaoNaoVisto) return { ok: false, erro: e.message, preco_regiao: e.regiao };
    if (e instanceof ErroDoCliente) return { ok: false, erro: e.message };
    console.error(e);
    return { ok: false, erro: "Não deu para enviar agora. Tente de novo em instantes ou chame no WhatsApp." };
  }
}

const Alteracao = z.object({
  codigo: z.string().max(20),
  tipo: z.enum(["entrega", "retirada"]),
  forma_pagamento: z.enum(["pix", "dinheiro", "cartao_credito"]),
  data: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Escolha o dia.").refine(dataExiste, "Escolha o dia."),
  observacoes: z.string().trim().max(500).optional().default(""),
  itens: z.array(z.object({ produto_id: z.uuid(), quantidade: z.number().int().min(0).max(500) })).max(100),
});

export type EntradaAlteracao = z.input<typeof Alteracao>;

/** Notas automáticas que são refeitas a cada alteração (as outras linhas da observação ficam). */
const NOTA_REFEITA = /^(📅 Dia a combinar|📍 Preço de Angra e Paraty|Abaixo do mínimo|1º pedido abaixo do mínimo|Taxa de entrega a definir|✏️ Alterado pelo cliente|Obs\. na alteração|🎁 Desconto de 1º pedido|Sem desconto de 1º pedido)/;

/**
 * O cliente corrige o próprio pedido pelo link de acompanhamento. Só vale enquanto o pedido está "novo"
 * (antes da equipe confirmar): depois disso, só pelo WhatsApp.
 */
export async function alterarPedidoCatalogo(entrada: EntradaAlteracao): Promise<ResultadoPedidoCatalogo> {
  const v = Alteracao.safeParse(entrada);
  if (!v.success) return { ok: false, erro: v.error.issues[0]?.message ?? "Confira os dados e tente de novo." };
  const d = v.data;
  if (!ehCodigo(d.codigo)) return { ok: false, erro: "Pedido não encontrado." };
  const hoje = hojeSP();

  const [catalogo, regras, cfg] = await Promise.all([lerCatalogo(true), lerRegras(), lerConfig()]);
  const produtos = new Map(catalogo.map((p) => [p.id, p]));
  if (d.itens.some((i) => i.quantidade > 0 && !produtos.has(i.produto_id))) {
    return { ok: false, erro: "Algum sabor saiu do catálogo. Atualize a página." };
  }

  try {
    const conferirRotas = await vigiarRotas();
    const r = await emTransacao(async (q) => {
      const [p] = await q<{
        id: string; numero: number; status: string; observacoes: string | null; data: string; cliente_id: string;
        distancia_km: number | null; pedido_minimo_manual: number | null; nome_loja: string; bairro: string | null; cidade: string | null;
        whatsapp: string | null; cep: string | null; logradouro: string | null; numero_end: string | null; novo_na_promo: boolean; criado_em: Date;
      }>(
        `select p.id, p.numero, p.status, p.observacoes, p.data_agendada::text as data, p.cliente_id, c.distancia_km, c.pedido_minimo_manual, c.nome_loja, c.bairro, c.cidade,
                c.whatsapp, c.cep, c.logradouro, c.numero as numero_end, p.criado_em >= $2::timestamptz as novo_na_promo, p.criado_em
           from pedidos p join clientes c on c.id = p.cliente_id
          where p.codigo_acompanhamento = $1 and p.canal = 'catalogo' for update of p`,
        [d.codigo, PRIMEIRO_PEDIDO.desde],
      );
      if (!p) throw new ErroDoCliente("Pedido não encontrado.");
      if (p.status !== "novo") throw new ErroDoCliente("Este pedido já foi confirmado. Para mudar, fale com a gente no WhatsApp.");
      const semData = d.tipo === "entrega" && semDataNoPedido(p);
      if (semData) d.data = p.data > hoje && !motivoSemEntrega(p.data) ? p.data : proximoDiaComEntrega(somarDias(hoje, 1));
      if (d.data < hoje || d.data > somarDias(hoje, 30)) throw new ErroDoCliente("Escolha um dia nos próximos 30 dias.");
      if (motivoSemEntrega(d.data)) throw new ErroDoCliente(semEntrega(d.data));
      // trocar de dia só para amanhã em diante (manter o dia que já estava pode)
      if (d.data !== p.data && d.data <= hoje) throw new ErroDoCliente("Os pedidos são com 1 dia de antecedência: escolha de amanhã em diante.");

      // na alteração o endereço é o do cadastro
      const regiao = d.tipo === "entrega" ? tabelaDoPedido(p, p.criado_em) : null;
      const especial = regiao && aplicarTabela(regiao, catalogo);
      const precos = especial ? new Map(especial.produtos.map((x) => [x.id, x])) : produtos;

      // pedido feito antes da promoção existir não ganha o desconto ao ser alterado
      const direito1 = p.novo_na_promo && (await temDireitoPrimeiroPedido(q, {
        clienteId: p.cliente_id,
        whatsapp: p.whatsapp,
        endereco: { cep: p.cep, logradouro: p.logradouro, numero: p.numero_end },
        excetoPedido: p.id,
      }));
      const calcular = (desconto_pedido_centavos: number) =>
        calcularPedido(
          {
            itens: d.itens,
            tipo: d.tipo,
            forma_pagamento: d.forma_pagamento,
            distancia_km: p.distancia_km,
            pedido_minimo_manual: p.pedido_minimo_manual,
            taxa_entrega_centavos: null,
            hora_agendada: null,
            desconto_pedido_centavos,
          },
          precos,
          especial?.regras ?? regras,
          cfg,
        );
      let calc = calcular(0);
      const desconto1 = descontoPrimeiroPedido(calc.total_caixas, direito1, d.tipo === "entrega");
      if (desconto1 > 0) calc = calcular(desconto1);
      if (calc.itens.length === 0) throw new ErroDoCliente("Deixe pelo menos um sabor. Para cancelar, fale no WhatsApp.");

      const quando = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }).format(new Date());
      // 1º pedido aceito abaixo do mínimo continua com a nota de 1º pedido (não vira "abaixo do mínimo" comum)
      const era1Abaixo = (p.observacoes ?? "").split("\n").some((l) => l.startsWith("1º pedido abaixo do mínimo"));
      const notas = [
        semData ? NOTA_DIA_A_COMBINAR : "",
        regiao ? TABELAS_DE_PRECO[regiao].nota : "",
        ...(p.observacoes ?? "").split("\n").filter((l) => l && !NOTA_REFEITA.test(l)),
        d.observacoes ? `Obs. na alteração: ${d.observacoes}` : "",
        calc.abaixo_do_minimo
          ? era1Abaixo
            ? `1º pedido abaixo do mínimo de ${calc.pedido_minimo} caixas: aceitar e encaixar no dia de rota da região (avisar o dia ao cliente).`
            : `Abaixo do mínimo de ${calc.pedido_minimo} caixas para a distância.`
          : "",
        p.distancia_km == null && d.tipo === "entrega" ? "Taxa de entrega a definir (cliente sem distância no cadastro)." : "",
        notaPrimeiroPedido(calc.total_caixas, calc.desconto_pedido_centavos, p.novo_na_promo && !direito1, d.tipo === "entrega"),
        `✏️ Alterado pelo cliente no catálogo em ${quando}.`,
      ].filter(Boolean);

      const pedido = {
        cliente_id: p.cliente_id,
        tipo: d.tipo,
        data_agendada: d.data,
        hora_agendada: null,
        forma_pagamento: d.forma_pagamento,
        observacoes: notas.join("\n").slice(0, 1000),
        subtotal_centavos: calc.subtotal_centavos,
        desconto_centavos: calc.desconto_centavos,
        taxa_entrega_sugerida_centavos: calc.taxa_entrega_sugerida_centavos,
        taxa_entrega_centavos: calc.taxa_entrega_centavos,
        acrescimo_cartao_centavos: calc.acrescimo_cartao_centavos,
        total_centavos: calc.total_centavos,
        total_caixas: calc.total_caixas,
        distancia_km_usada: d.tipo === "entrega" ? p.distancia_km : null,
        pedido_minimo_usado: calc.pedido_minimo,
        liberado_abaixo_minimo_por: null,
      };
      await q(`select salvar_pedido($1, $2, $3, false, false, null)`, [p.id, JSON.stringify(pedido), JSON.stringify(calc.itens)]);
      await q(`update pedidos set alterado_pelo_cliente_em = now() where id = $1`, [p.id]);
      return { id: p.id, numero: Number(p.numero), loja: p.nome_loja, cidade: p.cidade, bairro: p.bairro, calc, semData };
    });

    const h = await headers();
    const base = `${h.get("x-forwarded-proto") ?? "https"}://${h.get("host") ?? ""}`;
    const mensagem = mensagemPedidoCatalogo({
      numero: r.numero,
      loja: r.loja,
      itens: r.calc.itens.map((i) => ({ nome: produtos.get(i.produto_id)!.nome, quantidade: i.quantidade })),
      tipo: d.tipo,
      data: r.semData ? null : d.data,
      pagamento: d.forma_pagamento,
      total_centavos: r.calc.total_centavos,
      link: `${base}/pedir/p/${d.codigo}`,
    }).replace(/^Olá! Acabei de fazer o pedido/, "Olá! Alterei o pedido");
    revalidatePath("/pedidos");
    revalidatePath("/");
    after(async () => {
      const rota = r.semData ? (await resumoJuntando(r).catch(() => "")) || "Dia a combinar com o cliente" : await rotaDoPedido(r.id).catch(() => "");
      await avisarEquipe(`✏️ Cliente alterou o pedido nº ${r.numero}`, `${r.loja} · confira antes de confirmar${rota ? `\n🚚 ${rota}` : ""}`, `/pedidos/${r.id}`);
      await conferirRotas();
    });
    return { ok: true, codigo: d.codigo, numero: r.numero, mensagem };
  } catch (e) {
    if (e instanceof ErroDoCliente) return { ok: false, erro: e.message };
    console.error(e);
    return { ok: false, erro: "Não deu para salvar a alteração. Tente de novo ou chame no WhatsApp." };
  }
}

export type ResultadoEntrega = {
  km: number;
  taxa_centavos: number;
  /** taxa se o pedido ficar abaixo do mínimo (acima de 100 km); null = mesma taxa */
  taxa_abaixo_centavos: number | null;
  minimo: number | null;
  fora_do_raio: boolean;
} | null;

const EnderecoEntrega = z.object({
  cep: z.string().max(12).default(""),
  logradouro: z.string().max(120).default(""),
  numero: z.string().max(20).default(""),
  bairro: z.string().max(80).default(""),
  cidade: z.string().max(80).default(""),
  uf: z.string().max(2).default(""),
});

/** Tabela de preços da região que o endereço paga (null = normal). Com o WhatsApp de quem já é cliente, vale a distância do cadastro (igual ao gravar). */
export async function conferirPrecoRegiao(endereco: z.input<typeof EnderecoEntrega> & { whatsapp?: string }): Promise<{ entrega: ResultadoEntrega; preco_regiao: RegiaoDePreco | null }> {
  const entrega = await calcularEntrega(endereco);
  const v = EnderecoEntrega.safeParse(endereco);
  if (!v.success) return { entrega, preco_regiao: null };
  const whatsapp = normalizarWhatsapp(String(endereco.whatsapp ?? "").slice(0, 30));
  const cadastro = whatsapp
    ? await consultarUm<{ cidade: string | null; bairro: string | null; distancia_km: number | null }>(
        `select cidade, bairro, distancia_km from clientes where whatsapp = $1 and not loja_propria and not consumidor_final`,
        [whatsapp],
      )
    : null;
  return { entrega, preco_regiao: tabelaDaEntregaComCadastro(cadastro, v.data, entrega?.km ?? null) };
}

/** Prévia da entrega no catálogo: km pela rua, taxa e pedido mínimo para o endereço digitado. */
export async function calcularEntrega(endereco: z.input<typeof EnderecoEntrega>): Promise<ResultadoEntrega> {
  const v = EnderecoEntrega.safeParse(endereco);
  if (!v.success || (!v.data.logradouro && !v.data.cep)) return null;
  const cfg = await lerConfig();
  const km = await distanciaAteCliente(lojaDe(cfg), v.data);
  if (km == null) return null;
  return { km, taxa_centavos: taxaEntregaSugerida(km, cfg), taxa_abaixo_centavos: taxaAbaixoDoMinimo(km, cfg), minimo: pedidoMinimo(km, cfg), fora_do_raio: foraDoRaio(km, cfg) };
}

const Conferencia = z.object({
  whatsapp: z.string().max(30).default(""),
  cep: z.string().max(12).default(""),
  logradouro: z.string().max(120).default(""),
  numero: z.string().max(20).default(""),
  /** alterando um pedido: confere pelo cadastro dele, sem contar o próprio pedido */
  codigo: z.string().max(20).default(""),
});

/** O catálogo pergunta se o desconto do 1º pedido vale para este WhatsApp e endereço (o servidor confere de novo ao gravar). */
export async function conferirPrimeiroPedido(dados: z.input<typeof Conferencia>): Promise<boolean | null> {
  const v = Conferencia.safeParse(dados);
  if (!v.success) return null;
  try {
    if (v.data.codigo) {
      if (!ehCodigo(v.data.codigo)) return null;
      return await emTransacao(async (q) => {
        const [p] = await q<{ id: string; cliente_id: string; whatsapp: string | null; cep: string | null; logradouro: string | null; numero: string | null; novo: boolean }>(
          `select p.id, p.cliente_id, c.whatsapp, c.cep, c.logradouro, c.numero, p.criado_em >= $2::timestamptz as novo
             from pedidos p join clientes c on c.id = p.cliente_id where p.codigo_acompanhamento = $1 and p.canal = 'catalogo'`,
          [v.data.codigo, PRIMEIRO_PEDIDO.desde],
        );
        if (!p?.novo) return false;
        return temDireitoPrimeiroPedido(q, { clienteId: p.cliente_id, whatsapp: p.whatsapp, endereco: p, excetoPedido: p.id });
      });
    }
    const whatsapp = normalizarWhatsapp(v.data.whatsapp);
    if (!whatsapp) return null;
    return await emTransacao(async (q) => {
      const [c] = await q<{ id: string }>(`select id from clientes where whatsapp = $1 limit 1`, [whatsapp]);
      return temDireitoPrimeiroPedido(q, { clienteId: c?.id ?? null, whatsapp, endereco: v.data, excetoPedido: null });
    });
  } catch (e) {
    console.error(e);
    return null;
  }
}
