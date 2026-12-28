import "server-only";
import { randomBytes } from "node:crypto";
import { emTransacao } from "@/lib/db";
import { lerCatalogo, lerConfig, lerRegras } from "@/lib/dados";
import { avisarEquipe } from "@/lib/push";
import { gerarCodigo, origemDoPedidoCatalogo } from "@/lib/regras/catalogo";
import { formatarReais } from "@/lib/regras/dinheiro";
import { motivoSemEntrega, proximoDiaComEntrega } from "@/lib/regras/funcionamento";
import { formatarData, hojeSP, somarDias } from "@/lib/regras/horario";
import type { Origem } from "@/lib/regras/lead";
import { calcularPedido } from "@/lib/regras/pedido";
import { aplicarTabela, NOTA_CONFERIR_DISTANCIA, regiaoDePreco, tabelaDaEntregaComCadastro, TABELAS_DE_PRECO, type RegiaoDePreco } from "@/lib/regras/preco-regiao";
import { descontoPrimeiroPedido, mesmoEndereco, PRIMEIRO_PEDIDO, type Endereco } from "@/lib/regras/primeiro-pedido";
import { NOTA_DIA_A_COMBINAR, semDataNoPedido } from "@/lib/regras/rota-semanal";
import { normalizarWhatsapp } from "@/lib/regras/telefone";
import { distanciaAteCliente } from "@/lib/rota";
import { resumoJuntando, rotaDoPedido, rotaJuntandoDe } from "@/lib/rotas-regiao";

// Pedido "novo" que entra para a equipe confirmar: feito pelo cliente no /pedir ou pelo robô na conversa do WhatsApp.
// As regras (preço, taxa, mínimo, desconto do 1º pedido, data) são as mesmas nos dois.

/** Erro com texto que o cliente (ou o robô) pode ler. Desfaz a transação. */
export class ErroDoCliente extends Error {}

/** O endereço paga o preço da região e a tela ainda mostrava o normal: o cliente precisa ver o total novo antes de fechar. */
export class PrecoDaRegiaoNaoVisto extends ErroDoCliente {
  constructor(readonly regiao: RegiaoDePreco) {
    super(`Para o seu endereço vale a tabela de ${TABELAS_DE_PRECO[regiao].nome}. Atualizamos o total: confira e toque em fazer pedido de novo.`);
  }
}

/** "2026-13-45" passa no formato mas não existe: confere se a data volta igual. */
export function dataExiste(s: string) {
  const d = new Date(`${s}T12:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

export function semEntrega(data: string) {
  return `Não entregamos em ${formatarData(data)} (${motivoSemEntrega(data)}). O próximo dia com entrega é ${formatarData(proximoDiaComEntrega(data))}.`;
}

export function lojaDe(cfg: { fabrica_endereco: string; fabrica_cep: string | null; fabrica_lat: number | null; fabrica_lng: number | null }) {
  return { endereco: cfg.fabrica_endereco, cep: cfg.fabrica_cep, lat: cfg.fabrica_lat, lng: cfg.fabrica_lng };
}

export type Consulta = <L = Record<string, unknown>>(sql: string, params?: unknown[]) => Promise<L[]>;

/**
 * 1º pedido de verdade: nem a loja, nem o WhatsApp, nem o endereço já tiveram pedido (fora os cancelados).
 * Evita o mesmo cliente pegar o desconto de novo com outro cadastro.
 */
export async function temDireitoPrimeiroPedido(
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

export function notaPrimeiroPedido(caixas: number, aplicado: number, semDireito: boolean, entrega: boolean) {
  if (aplicado > 0) return `🎁 Desconto de 1º pedido: ${formatarReais(aplicado)} no total (${PRIMEIRO_PEDIDO.minimo_caixas}+ caixas).`;
  if (semDireito && caixas >= PRIMEIRO_PEDIDO.minimo_caixas && entrega) return "Sem desconto de 1º pedido: o WhatsApp ou o endereço já teve pedido.";
  return "";
}

export type DadosPedidoCatalogo = {
  whatsapp: string;
  loja: string;
  responsavel: string;
  cep: string;
  logradouro: string;
  numero: string;
  bairro: string;
  cidade: string;
  uf: string;
  tipo: "entrega" | "retirada";
  forma_pagamento: "pix" | "dinheiro" | "cartao_credito";
  data: string;
  observacoes: string;
  itens: { produto_id: string; quantidade: number }[];
};

export type ResumoPedido = {
  itens: { nome: string; quantidade: number }[];
  caixas: number;
  subtotal_centavos: number;
  desconto_centavos: number;
  taxa_entrega_centavos: number;
  acrescimo_cartao_centavos: number;
  total_centavos: number;
  distancia_km: number | null;
  /** tabela da região que valeu no pedido; null = preço normal */
  preco_regiao: RegiaoDePreco | null;
};

export type PedidoCriado = { id: string; numero: number; codigo: string; semData: boolean; nomes: ResumoPedido["itens"]; resumo: ResumoPedido };

/** Confere WhatsApp, dia e endereço. Em região sem data, devolve o dia provisório. */
export function conferirPedido(dados: DadosPedidoCatalogo): { d: DadosPedidoCatalogo; whatsapp: string; semData: boolean } {
  const d = { ...dados };
  const whatsapp = normalizarWhatsapp(d.whatsapp);
  if (!whatsapp) throw new ErroDoCliente("WhatsApp inválido. Use DDD + número, ex.: (21) 99999-8888.");
  const hoje = hojeSP();
  // região sem data no pedido: guarda um dia provisório e a equipe combina o dia da rota
  const semData = d.tipo === "entrega" && semDataNoPedido(d);
  if (semData) d.data = proximoDiaComEntrega(somarDias(hoje, 1));
  if (!dataExiste(d.data)) throw new ErroDoCliente("Escolha o dia.");
  // alta demanda: pedido com pelo menos 1 dia de antecedência
  if (d.data <= hoje || d.data > somarDias(hoje, 30)) throw new ErroDoCliente("Os pedidos são com 1 dia de antecedência: escolha de amanhã em diante.");
  if (motivoSemEntrega(d.data)) throw new ErroDoCliente(semEntrega(d.data));
  if (d.tipo === "entrega" && (!d.logradouro || !d.numero || !d.bairro)) throw new ErroDoCliente("Preencha o endereço da entrega.");
  return { d, whatsapp, semData };
}

/**
 * Grava o pedido como "novo" (não mexe no estoque; a equipe confirma). `antesDeGravar` roda com o total já calculado:
 * se lançar erro, nada fica gravado.
 */
export async function criarPedidoCatalogo(
  dados: DadosPedidoCatalogo,
  o: {
    origem: Origem;
    ipHash?: string | null;
    /** linha a mais na observação do pedido */
    nota?: string;
    /** tabela que a tela mostrou (null = normal); se o endereço paga outra, recusa e pede para conferir */
    viuPrecoRegiao?: RegiaoDePreco | null;
    antesDeGravar?: (q: Consulta, clienteId: string, resumo: ResumoPedido) => Promise<void>;
  },
): Promise<PedidoCriado> {
  const { d, whatsapp, semData } = conferirPedido(dados);
  const [catalogo, regras, cfg] = await Promise.all([lerCatalogo(true), lerRegras(), lerConfig()]);
  const produtos = new Map(catalogo.map((p) => [p.id, p]));
  if (d.itens.some((i) => i.quantidade > 0 && !produtos.has(i.produto_id))) {
    throw new ErroDoCliente("Algum sabor saiu do catálogo. Atualize a página.");
  }

  const codigo = gerarCodigo((n) => randomBytes(n));
  // distância pela rua (Google Maps ou mapa gratuito): vale para cliente novo ou sem distância no cadastro
  const kmCalculado = d.tipo === "entrega" ? await distanciaAteCliente(lojaDe(cfg), d) : null;

  return emTransacao(async (q) => {
    // cliente pelo WhatsApp: quem já é cliente cai no cadastro dele; quem é novo ganha um cadastro
    let [cliente] = await q<{ id: string; distancia_km: number | null; pedido_minimo_manual: number | null; nome_loja: string; cidade: string | null; bairro: string | null; ja_comprava: boolean }>(
      `select c.id, c.distancia_km, c.pedido_minimo_manual, c.nome_loja, c.cidade, c.bairro,
              exists (select 1 from pedidos p where p.cliente_id = c.id and p.status <> 'cancelado') as ja_comprava
         from clientes c where c.whatsapp = $1 and not c.loja_propria and not c.consumidor_final for update`,
      [whatsapp],
    );
    if (!cliente) {
      [cliente] = await q(
        `insert into clientes (nome_loja, responsavel, whatsapp, cep, logradouro, numero, bairro, cidade, uf, veio_do_catalogo, observacoes)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, true, 'Cadastro feito pelo próprio cliente no catálogo: confira o endereço e a distância.')
         returning id, distancia_km, pedido_minimo_manual, nome_loja, cidade, bairro, false as ja_comprava`,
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

    const regiao = d.tipo === "entrega" ? tabelaDaEntregaComCadastro(cliente, d, kmCalculado) : null;
    const especial = regiao && aplicarTabela(regiao, catalogo);
    const precos = especial ? new Map(especial.produtos.map((p) => [p.id, p])) : produtos;
    if (regiao && o.viuPrecoRegiao !== undefined && o.viuPrecoRegiao !== regiao) {
      const vistos = o.viuPrecoRegiao ? new Map(aplicarTabela(o.viuPrecoRegiao, catalogo).produtos.map((p) => [p.id, p])) : produtos;
      if (d.itens.some((i) => i.quantidade > 0 && precos.get(i.produto_id)!.preco_centavos !== vistos.get(i.produto_id)!.preco_centavos)) throw new PrecoDaRegiaoNaoVisto(regiao);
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
        precos,
        especial?.regras ?? regras,
        cfg,
      );
    let calc = calcular(0);
    const desconto1 = descontoPrimeiroPedido(calc.total_caixas, direito1, d.tipo === "entrega");
    if (desconto1 > 0) calc = calcular(desconto1);
    if (calc.itens.length === 0) throw new ErroDoCliente("Escolha pelo menos um sabor.");

    const nomes = calc.itens.map((i) => ({ nome: produtos.get(i.produto_id)!.nome, quantidade: i.quantidade }));
    const resumo: ResumoPedido = {
      itens: nomes,
      caixas: calc.total_caixas,
      subtotal_centavos: calc.subtotal_centavos,
      desconto_centavos: calc.desconto_centavos,
      taxa_entrega_centavos: calc.taxa_entrega_centavos,
      acrescimo_cartao_centavos: calc.acrescimo_cartao_centavos,
      total_centavos: calc.total_centavos,
      distancia_km: d.tipo === "entrega" && cliente.distancia_km != null ? Number(cliente.distancia_km) : null,
      preco_regiao: regiao,
    };
    await o.antesDeGravar?.(q, cliente.id, resumo);

    // o que o cliente escreveu e não bate com o cadastro vai na observação, para a equipe conferir
    const notas = [
      semData ? NOTA_DIA_A_COMBINAR : "",
      regiao ? TABELAS_DE_PRECO[regiao].nota : "",
      !regiao && d.tipo === "entrega" && regiaoDePreco(d) === "angra_paraty" && cliente.distancia_km == null ? NOTA_CONFERIR_DISTANCIA : "",
      o.nota ?? "",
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
        origemDoPedidoCatalogo(o.origem, cliente.ja_comprava),
        o.origem.utm_source ?? null,
        o.origem.utm_campaign ?? null,
        o.origem.utm_content ?? null,
        o.origem.fbclid ?? null,
        o.ipHash ?? null,
      ],
    );
    return { id: p.id, numero: Number(n.numero), codigo, semData, nomes, resumo };
  });
}

/** Apita no celular da equipe que entrou pedido. */
export async function avisarPedidoNovo(p: PedidoCriado, d: { loja: string; cidade?: string; bairro?: string }, peloRobo = false) {
  const { caixas, total_centavos } = p.resumo;
  const juntando = p.semData ? await rotaJuntandoDe(d).catch(() => null) : null;
  const rota = p.semData ? (juntando ? resumoJuntando(juntando) : "Dia a combinar com o cliente") : await rotaDoPedido(p.id).catch(() => "");
  await avisarEquipe(
    peloRobo ? `🤖 Pedido novo nº ${p.numero} (feito pelo robô)` : `🛎️ Pedido novo nº ${p.numero}`,
    `${d.loja} · ${caixas > 0 ? `${caixas} caixa${caixas === 1 ? "" : "s"} · ` : ""}${formatarReais(total_centavos)}${rota ? `\n🚚 ${rota}` : ""}`,
    `/pedidos/${p.id}`,
  );
}
