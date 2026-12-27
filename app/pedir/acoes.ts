"use server";

import { createHash, randomBytes } from "node:crypto";
import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { after } from "next/server";
import { z } from "zod";
import { consultarUm, emTransacao } from "@/lib/db";
import { lerCatalogo, lerConfig, lerRegras } from "@/lib/dados";
import { ehCodigo, gerarCodigo, mensagemPedidoCatalogo, origemDoPedidoCatalogo } from "@/lib/regras/catalogo";
import { formatarReais } from "@/lib/regras/dinheiro";
import { motivoSemEntrega, proximoDiaComEntrega } from "@/lib/regras/funcionamento";
import { formatarData, hojeSP, somarDias } from "@/lib/regras/horario";
import { avisarEquipe } from "@/lib/push";
import { NOTA_DIA_A_COMBINAR, semDataNoPedido } from "@/lib/regras/rota-semanal";
import { rotaDoPedido } from "@/lib/rotas-regiao";
import { distanciaAteCliente } from "@/lib/rota";
import { foraDoRaio, pedidoMinimo, taxaAbaixoDoMinimo, taxaEntregaSugerida } from "@/lib/regras/entrega";
import { lerOrigem } from "@/lib/regras/lead";
import { calcularPedido } from "@/lib/regras/pedido";
import { normalizarWhatsapp } from "@/lib/regras/telefone";
import { descontoPrimeiroPedido, mesmoEndereco, PRIMEIRO_PEDIDO, type Endereco } from "@/lib/regras/primeiro-pedido";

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
  inicio: z.number().int().nonnegative(),
  armadilha: z.string().optional().default(""),
});

export type EntradaPedidoCatalogo = z.input<typeof Entrada>;
export type ResultadoPedidoCatalogo =
  | { ok: true; codigo: string; numero: number; mensagem: string }
  | { ok: false; erro: string };

const MAX_POR_HORA = 6;

/** Pedido feito pelo próprio cliente no catálogo. Entra como "novo": a equipe confere e confirma no sistema. */
export async function enviarPedidoCatalogo(entrada: EntradaPedidoCatalogo): Promise<ResultadoPedidoCatalogo> {
  const v = Entrada.safeParse(entrada);
  if (!v.success) return { ok: false, erro: v.error.issues[0]?.message ?? "Confira os dados e tente de novo." };
  const d = v.data;

  const whatsapp = normalizarWhatsapp(d.whatsapp);
  if (!whatsapp) return { ok: false, erro: "WhatsApp inválido. Use DDD + número, ex.: (21) 99999-8888." };
  const hoje = hojeSP();
  // região sem data no pedido: guarda um dia provisório e a equipe combina o dia da rota
  const semData = d.tipo === "entrega" && semDataNoPedido(d);
  if (semData) d.data = proximoDiaComEntrega(somarDias(hoje, 1));
  // alta demanda: pedido com pelo menos 1 dia de antecedência
  if (d.data <= hoje || d.data > somarDias(hoje, 30)) return { ok: false, erro: "Os pedidos são com 1 dia de antecedência: escolha de amanhã em diante." };
  if (motivoSemEntrega(d.data)) return { ok: false, erro: semEntrega(d.data) };
  if (d.tipo === "entrega" && (!d.logradouro || !d.numero || !d.bairro)) return { ok: false, erro: "Preencha o endereço da entrega." };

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

  const [catalogo, regras, cfg] = await Promise.all([lerCatalogo(true), lerRegras(), lerConfig()]);
  const produtos = new Map(catalogo.map((p) => [p.id, p]));
  if (d.itens.some((i) => i.quantidade > 0 && !produtos.has(i.produto_id))) {
    return { ok: false, erro: "Algum sabor saiu do catálogo. Atualize a página." };
  }

  const origem = lerOrigem(d.busca);
  const codigo = gerarCodigo((n) => randomBytes(n));
  // distância pela rua (Google Maps ou mapa gratuito): vale para cliente novo ou sem distância no cadastro
  const kmCalculado = d.tipo === "entrega" ? await distanciaAteCliente(lojaDe(cfg), d) : null;

  try {
    const r = await emTransacao(async (q) => {
      // cliente pelo WhatsApp: quem já é cliente cai no cadastro dele; quem é novo ganha um cadastro
      let [cliente] = await q<{ id: string; distancia_km: number | null; pedido_minimo_manual: number | null; nome_loja: string; ja_comprava: boolean }>(
        `select c.id, c.distancia_km, c.pedido_minimo_manual, c.nome_loja,
                exists (select 1 from pedidos p where p.cliente_id = c.id and p.status <> 'cancelado') as ja_comprava
           from clientes c where c.whatsapp = $1 and not c.loja_propria and not c.consumidor_final for update`,
        [whatsapp],
      );
      if (!cliente) {
        [cliente] = await q(
          `insert into clientes (nome_loja, responsavel, whatsapp, cep, logradouro, numero, bairro, cidade, uf, veio_do_catalogo, observacoes)
           values ($1, $2, $3, $4, $5, $6, $7, $8, $9, true, 'Cadastro feito pelo próprio cliente no catálogo: confira o endereço e a distância.')
           returning id, distancia_km, pedido_minimo_manual, nome_loja, false as ja_comprava`,
          [
            d.loja,
            d.responsavel || null,
            whatsapp,
            d.cep.replace(/\D/g, "") || null,
            d.logradouro || null,
            d.numero || null,
            d.bairro || null,
            d.cidade || null,
            d.uf.toUpperCase() || null,
          ],
        );
      }
      if (cliente.distancia_km == null && kmCalculado != null) {
        await q(`update clientes set distancia_km = $2 where id = $1 and distancia_km is null`, [cliente.id, kmCalculado]);
        cliente = { ...cliente, distancia_km: kmCalculado };
      }

      const direito1 = !cliente.ja_comprava && (await temDireitoPrimeiroPedido(q, { clienteId: cliente.id, whatsapp, endereco: d, excetoPedido: null }));
      const calcular = (desconto_pedido_centavos: number) =>
        calcularPedido(
          {
            itens: d.itens,
            tipo: d.tipo,
            forma_pagamento: d.forma_pagamento,
            distancia_km: cliente.distancia_km,
            pedido_minimo_manual: cliente.pedido_minimo_manual,
            taxa_entrega_centavos: null,
            hora_agendada: null,
            desconto_pedido_centavos,
          },
          produtos,
          regras,
          cfg,
        );
      let calc = calcular(0);
      const desconto1 = descontoPrimeiroPedido(calc.total_caixas, direito1, d.tipo === "entrega");
      if (desconto1 > 0) calc = calcular(desconto1);
      if (calc.itens.length === 0) throw new ErroDoCliente("Escolha pelo menos um sabor.");

      // o que o cliente escreveu e não bate com o cadastro vai na observação, para a equipe conferir
      const notas = [
        semData ? NOTA_DIA_A_COMBINAR : "",
        d.observacoes,
        cliente.nome_loja.toLowerCase() !== d.loja.toLowerCase() ? `Nome informado no catálogo: ${d.loja}` : "",
        d.tipo === "entrega" && cliente.ja_comprava ? `Endereço informado: ${[d.logradouro, d.numero, d.bairro, d.cidade].filter(Boolean).join(", ")}` : "",
        calc.abaixo_do_minimo
          ? cliente.ja_comprava
            ? `Abaixo do mínimo de ${calc.pedido_minimo} caixas para a distância.`
            : `1º pedido abaixo do mínimo de ${calc.pedido_minimo} caixas: aceitar e encaixar no dia de rota da região (avisar o dia ao cliente).`
          : "",
        cliente.distancia_km == null && d.tipo === "entrega" ? "Taxa de entrega a definir (cliente sem distância no cadastro)." : "",
        notaPrimeiroPedido(calc.total_caixas, calc.desconto_pedido_centavos, !cliente.ja_comprava && !direito1, d.tipo === "entrega"),
      ].filter(Boolean);

      const pedido = {
        cliente_id: cliente.id,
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
        distancia_km_usada: d.tipo === "entrega" ? cliente.distancia_km : null,
        pedido_minimo_usado: calc.pedido_minimo,
        liberado_abaixo_minimo_por: null,
      };
      // sem confirmar: não mexe no estoque. A reserva acontece quando a equipe confirma.
      const [p] = await q<{ id: string }>(`select salvar_pedido(null, $1, $2, false, false, null) as id`, [
        JSON.stringify(pedido),
        JSON.stringify(calc.itens),
      ]);
      const [n] = await q<{ numero: number }>(
        `update pedidos set canal = 'catalogo', codigo_acompanhamento = $2, origem_venda = $3, utm_source = $4, utm_campaign = $5,
                utm_content = $6, fbclid = $7, ip_hash = $8
          where id = $1 returning numero`,
        [
          p.id,
          codigo,
          origemDoPedidoCatalogo(origem, cliente.ja_comprava),
          origem.utm_source ?? null,
          origem.utm_campaign ?? null,
          origem.utm_content ?? null,
          origem.fbclid ?? null,
          ipHash,
        ],
      );
      return { id: p.id, numero: Number(n.numero), calc };
    });

    const base = `${h.get("x-forwarded-proto") ?? "https"}://${h.get("host") ?? ""}`;
    const mensagem = mensagemPedidoCatalogo({
      numero: r.numero,
      loja: d.loja,
      itens: r.calc.itens.map((i) => ({ nome: produtos.get(i.produto_id)!.nome, quantidade: i.quantidade })),
      tipo: d.tipo,
      data: semData ? null : d.data,
      pagamento: d.forma_pagamento,
      total_centavos: r.calc.total_centavos,
      link: `${base}/pedir/p/${codigo}`,
    });
    revalidatePath("/pedidos");
    revalidatePath("/");
    const caixas = r.calc.total_caixas;
    after(async () => {
      const rota = semData ? "Dia a combinar com o cliente" : await rotaDoPedido(r.id).catch(() => "");
      await avisarEquipe(
        `🛎️ Pedido novo nº ${r.numero}`,
        `${d.loja} · ${caixas > 0 ? `${caixas} caixa${caixas === 1 ? "" : "s"} · ` : ""}${formatarReais(r.calc.total_centavos)}${rota ? `\n🚚 ${rota}` : ""}`,
        `/pedidos/${r.id}`,
      );
    });
    return { ok: true, codigo, numero: r.numero, mensagem };
  } catch (e) {
    if (e instanceof ErroDoCliente) return { ok: false, erro: e.message };
    console.error(e);
    return { ok: false, erro: "Não deu para enviar agora. Tente de novo em instantes ou chame no WhatsApp." };
  }
}

class ErroDoCliente extends Error {}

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
/** "2026-13-45" passa no formato mas não existe: confere se a data volta igual. */
function dataExiste(s: string) {
  const d = new Date(`${s}T12:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

const NOTA_REFEITA = /^(📅 Dia a combinar|Abaixo do mínimo|1º pedido abaixo do mínimo|Taxa de entrega a definir|✏️ Alterado pelo cliente|Obs\. na alteração|🎁 Desconto de 1º pedido|Sem desconto de 1º pedido)/;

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
    const r = await emTransacao(async (q) => {
      const [p] = await q<{
        id: string; numero: number; status: string; observacoes: string | null; data: string; cliente_id: string;
        distancia_km: number | null; pedido_minimo_manual: number | null; nome_loja: string; bairro: string | null; cidade: string | null;
        whatsapp: string | null; cep: string | null; logradouro: string | null; numero_end: string | null; novo_na_promo: boolean;
      }>(
        `select p.id, p.numero, p.status, p.observacoes, p.data_agendada::text as data, p.cliente_id, c.distancia_km, c.pedido_minimo_manual, c.nome_loja, c.bairro, c.cidade,
                c.whatsapp, c.cep, c.logradouro, c.numero as numero_end, p.criado_em >= $2::timestamptz as novo_na_promo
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
          produtos,
          regras,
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
      return { id: p.id, numero: Number(p.numero), loja: p.nome_loja, calc, semData };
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
      const rota = r.semData ? "Dia a combinar com o cliente" : await rotaDoPedido(r.id).catch(() => "");
      await avisarEquipe(`✏️ Cliente alterou o pedido nº ${r.numero}`, `${r.loja} · confira antes de confirmar${rota ? `\n🚚 ${rota}` : ""}`, `/pedidos/${r.id}`);
    });
    return { ok: true, codigo: d.codigo, numero: r.numero, mensagem };
  } catch (e) {
    if (e instanceof ErroDoCliente) return { ok: false, erro: e.message };
    console.error(e);
    return { ok: false, erro: "Não deu para salvar a alteração. Tente de novo ou chame no WhatsApp." };
  }
}

function lojaDe(cfg: { fabrica_endereco: string; fabrica_cep: string | null; fabrica_lat: number | null; fabrica_lng: number | null }) {
  return { endereco: cfg.fabrica_endereco, cep: cfg.fabrica_cep, lat: cfg.fabrica_lat, lng: cfg.fabrica_lng };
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

/** Prévia da entrega no catálogo: km pela rua, taxa e pedido mínimo para o endereço digitado. */
export async function calcularEntrega(endereco: z.input<typeof EnderecoEntrega>): Promise<ResultadoEntrega> {
  const v = EnderecoEntrega.safeParse(endereco);
  if (!v.success || (!v.data.logradouro && !v.data.cep)) return null;
  const cfg = await lerConfig();
  const km = await distanciaAteCliente(lojaDe(cfg), v.data);
  if (km == null) return null;
  return { km, taxa_centavos: taxaEntregaSugerida(km, cfg), taxa_abaixo_centavos: taxaAbaixoDoMinimo(km, cfg), minimo: pedidoMinimo(km, cfg), fora_do_raio: foraDoRaio(km, cfg) };
}

function semEntrega(data: string) {
  return `Não entregamos em ${formatarData(data)} (${motivoSemEntrega(data)}). O próximo dia com entrega é ${formatarData(proximoDiaComEntrega(data))}.`;
}

type Consulta = <L = Record<string, unknown>>(sql: string, params?: unknown[]) => Promise<L[]>;

/**
 * 1º pedido de verdade: nem a loja, nem o WhatsApp, nem o endereço já tiveram pedido (fora os cancelados).
 * Evita o mesmo cliente pegar o desconto de novo com outro cadastro.
 */
async function temDireitoPrimeiroPedido(
  q: Consulta,
  o: { clienteId: string | null; whatsapp: string | null; endereco: Endereco; excetoPedido: string | null },
): Promise<boolean> {
  const [ja] = await q<{ sim: boolean }>(
    `select exists (
       select 1 from pedidos p join clientes c on c.id = p.cliente_id
        where p.status <> 'cancelado' and ($3::uuid is null or p.id <> $3)
          and (p.cliente_id = $1::uuid or ($2::text is not null and c.whatsapp = $2))
     ) as sim`,
    [o.clienteId, o.whatsapp, o.excetoPedido],
  );
  if (ja?.sim) return false;
  const digitos = (o.endereco.numero ?? "").replace(/\D/g, "");
  if (!o.endereco.logradouro && !o.endereco.cep) return true;
  // mesmo número da casa em outro cadastro com pedido: confere a rua (ou o CEP) já normalizada
  const outros = await q<Endereco>(
    `select c.cep, c.logradouro, c.numero from clientes c
      where ($1::uuid is null or c.id <> $1) and regexp_replace(coalesce(c.numero, ''), '\\D', '', 'g') = $2
        and exists (select 1 from pedidos p where p.cliente_id = c.id and p.status <> 'cancelado' and ($3::uuid is null or p.id <> $3))`,
    [o.clienteId, digitos, o.excetoPedido],
  );
  return !outros.some((e) => mesmoEndereco(e, o.endereco));
}

function notaPrimeiroPedido(caixas: number, aplicado: number, semDireito: boolean, entrega: boolean) {
  if (aplicado > 0) return `🎁 Desconto de 1º pedido: ${formatarReais(aplicado)} no total (${PRIMEIRO_PEDIDO.minimo_caixas}+ caixas).`;
  if (semDireito && caixas >= PRIMEIRO_PEDIDO.minimo_caixas && entrega) return "Sem desconto de 1º pedido: o WhatsApp ou o endereço já teve pedido.";
  return "";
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
