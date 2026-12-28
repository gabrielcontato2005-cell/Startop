"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import type { EstadoAcao } from "@/components/formulario";
import { consultar, consultarUm, ehEstoqueInsuficiente, emTransacao, mensagemDoBanco } from "@/lib/db";
import { ehUuid, lerCatalogo, lerConfig, lerRegras } from "@/lib/dados";
import { lerReais, percentualDe } from "@/lib/regras/dinheiro";
import { ORIGENS_VENDA, calcularPedido, precoConsumidor, precoDeCusto, type FormaPagamento, type OrigemVenda, type RegraDesconto, type TipoPedido } from "@/lib/regras/pedido";
import { aplicarTabela, tabelaDoPedido } from "@/lib/regras/preco-regiao";
import { dataValida } from "@/lib/regras/horario";
import { descontoPedidoNaEdicao } from "@/lib/regras/primeiro-pedido";
import { normalizarWhatsapp } from "@/lib/regras/telefone";
import { vigiarRotas } from "@/lib/rotas-regiao";
import { exigirEquipe, exigirUsuario } from "@/lib/sessao";
import { ligarVendaAoLead } from "@/lib/venda-do-lead";

export type EnvioPedido = {
  id?: string;
  cliente_id: string;
  tipo: TipoPedido;
  data_agendada: string;
  hora_agendada: string | null;
  forma_pagamento: FormaPagamento;
  taxa_entrega_centavos: number | null;
  observacoes: string;
  itens: { produto_id: string; quantidade: number }[];
  confirmar: boolean;
  /** dono: libera entrega abaixo do mínimo ou fora do raio */
  liberar_minimo: boolean;
  /** dono: vende mesmo sem estoque */
  forcar_estoque: boolean;
  /** venda avulsa: quem comprou (opcional) */
  comprador_nome?: string;
  comprador_telefone?: string;
  /** de onde veio a venda; obrigatório no pedido novo (venda avulsa é sempre "avulsa") */
  origem_venda?: OrigemVenda | null;
  /** fiado: paga depois (até 7 dias), sem desconto de volume. Ausente na edição = mantém o que estava */
  fiado?: boolean;
};

export type RespostaPedido = { ok: true; id: string } | { ok: false; erro: string; semEstoque?: boolean };

/**
 * Grava o pedido. O servidor recalcula tudo a partir do banco (preço, desconto, taxa, mínimo):
 * a tela só manda itens, cliente e escolhas.
 */
export async function salvarPedido(envio: EnvioPedido): Promise<RespostaPedido> {
  const u = await exigirEquipe();
  const dono = u.perfil === "dono";

  if (!ehUuid(envio.cliente_id)) return { ok: false, erro: "Escolha o cliente." };
  if (envio.id && !ehUuid(envio.id)) return { ok: false, erro: "Pedido inválido." };
  if (!["entrega", "retirada"].includes(envio.tipo)) return { ok: false, erro: "Escolha entrega ou retirada." };
  if (!["pix", "dinheiro", "cartao_credito"].includes(envio.forma_pagamento)) return { ok: false, erro: "Escolha a forma de pagamento." };
  if (!dataValida(envio.data_agendada)) return { ok: false, erro: "Data inválida." };
  if (envio.hora_agendada && !/^\d{2}:\d{2}$/.test(envio.hora_agendada)) return { ok: false, erro: "Horário inválido." };
  if (!Array.isArray(envio.itens) || envio.itens.some((i) => !ehUuid(i.produto_id) || !Number.isInteger(i.quantidade) || i.quantidade < 0 || i.quantidade > 10000)) {
    return { ok: false, erro: "Confira as quantidades." };
  }
  if (envio.origem_venda != null && !ORIGENS_VENDA.includes(envio.origem_venda)) return { ok: false, erro: "Origem da venda inválida." };
  if (envio.taxa_entrega_centavos != null && (!Number.isInteger(envio.taxa_entrega_centavos) || envio.taxa_entrega_centavos < 0)) {
    return { ok: false, erro: "Taxa de entrega inválida." };
  }

  const [cliente, catalogo, regras, cfg] = await Promise.all([
    consultarUm<{ distancia_km: number | null; pedido_minimo_manual: number | null; ativo: boolean; loja_propria: boolean; consumidor_final: boolean; cidade: string | null; bairro: string | null }>(
      `select distancia_km, pedido_minimo_manual, ativo, loja_propria, consumidor_final, cidade, bairro from clientes where id = $1`,
      [envio.cliente_id],
    ),
    lerCatalogo(false),
    lerRegras(),
    lerConfig(),
  ]);
  if (!cliente) return { ok: false, erro: "Cliente não encontrado." };
  // desconto_pedido = o que foi abatido no total (1º pedido), fora o desconto por caixa dos itens
  const antes = envio.id
    ? await consultarUm<{ fiado: boolean; desconto_pedido: number; criado_em: Date }>(
        `select fiado, criado_em, desconto_centavos - coalesce((select sum(i.desconto_centavos) from itens_pedido i where i.pedido_id = p.id), 0) as desconto_pedido
           from pedidos p where id = $1`,
        [envio.id],
      )
    : null;
  // fiado só vale para loja cliente: loja própria e venda avulsa têm preço próprio
  const fiado = !cliente.loja_propria && !cliente.consumidor_final && (envio.fiado ?? antes?.fiado ?? false);

  if (cliente.loja_propria && !dono) return { ok: false, erro: "Pedido da loja própria só o dono faz." };

  const compradorNome = cliente.consumidor_final ? (envio.comprador_nome ?? "").trim().slice(0, 80) || null : null;
  const telefoneDigitado = cliente.consumidor_final ? (envio.comprador_telefone ?? "").trim() : "";
  const compradorTelefone = telefoneDigitado ? normalizarWhatsapp(telefoneDigitado) : null;
  if (telefoneDigitado && !compradorTelefone) return { ok: false, erro: "WhatsApp do comprador inválido." };
  const origem: OrigemVenda | null = cliente.consumidor_final ? "avulsa" : (envio.origem_venda ?? null);
  if (!envio.id && !origem) return { ok: false, erro: "Marque de onde veio a venda (tráfego, indicação, recorrente ou avulsa)." };

  let produtos = new Map(catalogo.map((p) => [p.id, p]));
  if (envio.itens.some((i) => i.quantidade > 0 && !produtos.get(i.produto_id)?.ativo)) {
    return { ok: false, erro: "Algum produto saiu de linha. Recarregue a página." };
  }
  let regrasUsadas: RegraDesconto[] = regras;
  let minimoManual = cliente.pedido_minimo_manual;
  if (cliente.loja_propria) {
    const custos = await consultar<{ id: string; custo: number }>(`select id, custo_unitario_centavos as custo from v_produtos`);
    const aCusto = precoDeCusto(produtos, new Map(custos.map((c) => [c.id, Number(c.custo)])));
    produtos = aCusto.produtos;
    regrasUsadas = aCusto.regras;
    minimoManual = aCusto.pedido_minimo_manual;
  } else if (cliente.consumidor_final) {
    const consumidor = precoConsumidor(produtos);
    produtos = consumidor.produtos;
    regrasUsadas = consumidor.regras;
    minimoManual = consumidor.pedido_minimo_manual;
  } else {
    const regiao = envio.tipo === "entrega" ? tabelaDoPedido(cliente, antes?.criado_em ?? new Date()) : null;
    if (regiao) {
      const tabela = aplicarTabela(regiao, catalogo);
      produtos = new Map(tabela.produtos.map((p) => [p.id, p]));
      regrasUsadas = tabela.regras;
    }
  }
  // fiado não leva desconto de volume
  if (fiado) regrasUsadas = [];

  const calcular = (desconto_pedido_centavos: number) =>
    calcularPedido(
      {
        itens: envio.itens,
        tipo: envio.tipo,
        forma_pagamento: envio.forma_pagamento,
        distancia_km: cliente.distancia_km,
        pedido_minimo_manual: minimoManual,
        taxa_entrega_centavos: envio.taxa_entrega_centavos,
        hora_agendada: envio.hora_agendada,
        desconto_pedido_centavos,
      },
      produtos,
      regrasUsadas,
      cfg,
    );
  let calc = calcular(0);
  const descontoPedido = descontoPedidoNaEdicao(antes?.desconto_pedido ?? 0, calc.total_caixas, envio.tipo === "entrega", fiado);
  if (descontoPedido) calc = calcular(descontoPedido);

  if (calc.itens.length === 0) return { ok: false, erro: "Adicione pelo menos uma caixa." };
  if (calc.fora_do_horario) {
    return { ok: false, erro: `Horário fora do funcionamento (${cfg.horario_abertura} às ${cfg.horario_fechamento}).` };
  }
  // o 1º pedido pode sair abaixo do mínimo, encaixado na rota da região: a equipe libera sem o dono
  const primeiro =
    envio.liberar_minimo && !dono
      ? !(await consultarUm(`select 1 from pedidos where cliente_id = $1 and status <> 'cancelado' and id is distinct from $2::uuid limit 1`, [envio.cliente_id, envio.id ?? null]))
      : false;
  const liberar = envio.liberar_minimo && (dono || (primeiro && !calc.fora_do_raio));
  if (calc.fora_do_raio && !liberar) return { ok: false, erro: `Cliente fora do raio de entrega (${cfg.raio_max_km} km).` };
  if (calc.abaixo_do_minimo && !liberar) {
    return { ok: false, erro: `Entrega pede no mínimo ${calc.pedido_minimo} caixas (o pedido tem ${calc.total_caixas}).` };
  }

  const pedido = {
    cliente_id: envio.cliente_id,
    tipo: envio.tipo,
    data_agendada: envio.data_agendada,
    hora_agendada: envio.hora_agendada || null,
    forma_pagamento: envio.forma_pagamento,
    observacoes: envio.observacoes?.slice(0, 1000) ?? "",
    subtotal_centavos: calc.subtotal_centavos,
    desconto_centavos: calc.desconto_centavos,
    taxa_entrega_sugerida_centavos: calc.taxa_entrega_sugerida_centavos,
    taxa_entrega_centavos: calc.taxa_entrega_centavos,
    acrescimo_cartao_centavos: calc.acrescimo_cartao_centavos,
    total_centavos: calc.total_centavos,
    total_caixas: calc.total_caixas,
    distancia_km_usada: envio.tipo === "entrega" ? cliente.distancia_km : null,
    pedido_minimo_usado: calc.pedido_minimo,
    liberado_abaixo_minimo_por: liberar && (calc.abaixo_do_minimo || calc.fora_do_raio) ? u.id : null,
  };

  try {
    const conferirRotas = await vigiarRotas();
    const id = await emTransacao(async (q) => {
      const [r] = await q<{ id: string }>(`select salvar_pedido($1, $2, $3, $4, $5, $6) as id`, [
        envio.id ?? null,
        JSON.stringify(pedido),
        JSON.stringify(calc.itens),
        envio.confirmar,
        dono && envio.forcar_estoque,
        u.id,
      ]);
      // na edição sem marca (pedido antigo) a origem fica como estava
      await q(
        `update pedidos set comprador_nome = $2, comprador_telefone = $3, origem_venda = coalesce($4, origem_venda), fiado = $5
          where id = $1 and (comprador_nome, comprador_telefone, origem_venda, fiado) is distinct from ($2::text, $3::text, coalesce($4, origem_venda), $5::boolean)`,
        [r.id, compradorNome, compradorTelefone, origem, fiado],
      );
      return r.id;
    });
    if (envio.confirmar) await fecharLead(id);
    after(conferirRotas);
    revalidatePath("/pedidos");
    revalidatePath("/");
    return { ok: true, id };
  } catch (e) {
    return { ok: false, erro: mensagemDoBanco(e), semEstoque: ehEstoqueInsuficiente(e) };
  }
}

/** Último pedido e sabores habituais do cliente, para o "repetir pedido" da tela de novo pedido. */
export async function habitosDoCliente(clienteId: string) {
  await exigirEquipe();
  if (!ehUuid(clienteId)) return { ultimo: [], habituais: [], ultimaData: null };
  const [ultimo, habituais] = await Promise.all([
    consultar<{ produto_id: string; quantidade: number; data_agendada: string }>(
      `select i.produto_id, i.quantidade, p.data_agendada from itens_pedido i
         join (select id, data_agendada from pedidos where cliente_id = $1 and status <> 'cancelado'
               order by data_agendada desc, numero desc limit 1) p on p.id = i.pedido_id`,
      [clienteId],
    ),
    consultar<{ produto_id: string }>(
      `select i.produto_id from itens_pedido i join pedidos v on v.id = i.pedido_id
        where v.cliente_id = $1 and v.status not in ('novo', 'cancelado') group by 1 order by sum(i.quantidade) desc limit 6`,
      [clienteId],
    ),
  ]);
  return {
    ultimo: ultimo.map(({ produto_id, quantidade }) => ({ produto_id, quantidade })),
    ultimaData: ultimo[0]?.data_agendada ?? null,
    habituais: habituais.map((h) => h.produto_id),
  };
}

export async function mudarStatus(_: EstadoAcao, dados: FormData): Promise<EstadoAcao> {
  const u = await exigirUsuario();
  const id = String(dados.get("id") ?? "");
  const status = String(dados.get("status") ?? "");
  const motivo = String(dados.get("motivo") ?? "").trim();
  const forcar = u.perfil === "dono" && dados.get("forcar") === "sim";
  if (!ehUuid(id)) return { erro: "Pedido inválido." };
  // entregador só marca entregue
  if (u.perfil === "entregador" && !["saiu_para_entrega", "entregue"].includes(status)) return { erro: "Sem permissão." };
  if (status === "cancelado" && !motivo) return { erro: "Escreva o motivo do cancelamento." };
  const fiado = status === "confirmado" && u.perfil !== "entregador" && dados.get("fiado") === "sim";
  try {
    await emTransacao(async (q) => {
      if (fiado) await marcarFiado(q, id);
      await q(`select mudar_status_pedido($1, $2, $3, $4, $5)`, [id, status, u.id, motivo || null, forcar]);
    });
  } catch (e) {
    return { erro: mensagemDoBanco(e) };
  }
  if (status !== "cancelado") await fecharLead(id);
  revalidatePath("/pedidos");
  revalidatePath(`/pedidos/${id}`);
  revalidatePath("/separacao");
  revalidatePath("/rotas");
  revalidatePath("/");
  return null;
}

/** Liga a venda ao lead depois de gravar: se falhar, o pedido confirmado continua valendo. */
async function fecharLead(pedidoId: string) {
  await ligarVendaAoLead(consultar, pedidoId).catch((e) => console.error("ligar venda ao lead", e));
}

type Consulta = <T = Record<string, unknown>>(sql: string, params?: unknown[]) => Promise<T[]>;

/** Marca o pedido como fiado e tira o desconto de volume (itens e totais), antes de confirmar. */
async function marcarFiado(q: Consulta, id: string) {
  const [p] = await q<{ status: string; forma_pagamento: string; subtotal_centavos: number; taxa_entrega_centavos: number; loja_propria: boolean; consumidor_final: boolean }>(
    `select p.status, p.forma_pagamento, p.subtotal_centavos, p.taxa_entrega_centavos, c.loja_propria, c.consumidor_final
       from pedidos p join clientes c on c.id = p.cliente_id where p.id = $1 for update of p`,
    [id],
  );
  if (!p || p.status !== "novo" || p.loja_propria || p.consumidor_final) return;
  const cfg = await lerConfig();
  const base = Number(p.subtotal_centavos) + Number(p.taxa_entrega_centavos);
  const acrescimo = p.forma_pagamento === "cartao_credito" ? percentualDe(base, cfg.cartao_acrescimo_pct) : 0;
  await q(`update itens_pedido set total_centavos = total_centavos + desconto_centavos, desconto_centavos = 0 where pedido_id = $1 and desconto_centavos <> 0`, [id]);
  await q(
    `update pedidos set fiado = true, desconto_centavos = 0, acrescimo_cartao_centavos = $2, total_centavos = $3 where id = $1`,
    [id, acrescimo, base + acrescimo],
  );
}

export async function registrarPagamento(_: EstadoAcao, dados: FormData): Promise<EstadoAcao> {
  const u = await exigirUsuario();
  const id = String(dados.get("id") ?? "");
  const valor = lerReais(String(dados.get("valor") ?? ""));
  const forma = String(dados.get("forma") ?? "");
  if (!ehUuid(id)) return { erro: "Pedido inválido." };
  if (valor == null || valor <= 0) return { erro: "Valor inválido." };
  if (!["pix", "dinheiro", "cartao_credito"].includes(forma)) return { erro: "Escolha a forma." };
  try {
    // trava o pedido: dois toques no botão entram em fila, e o segundo vê o pagamento do primeiro
    const recusa = await emTransacao(async (q): Promise<EstadoAcao> => {
      const [p] = await q<{ status: string; status_pagamento: string }>(`select status, status_pagamento from pedidos where id = $1 for update`, [id]);
      if (!p || p.status === "cancelado") return { erro: "Pedido cancelado não recebe pagamento." };
      const [repetido] = await q(
        `select 1 from pagamentos where pedido_id = $1 and valor_centavos = $2 and forma = $3 and recebido_em > now() - interval '30 seconds'`,
        [id, valor, forma],
      );
      if (repetido) return { ok: "Pagamento já registrado." };
      if (p.status_pagamento === "pago") return { erro: "Este pedido já está pago." };
      await q(`insert into pagamentos (pedido_id, valor_centavos, forma, recebido_por, observacao) values ($1, $2, $3, $4, $5)`, [
        id,
        valor,
        forma,
        u.id,
        String(dados.get("observacao") ?? "").trim() || null,
      ]);
      return null;
    });
    if (recusa) return recusa;
  } catch (e) {
    return { erro: mensagemDoBanco(e) };
  }
  revalidatePath(`/pedidos/${id}`);
  revalidatePath("/pedidos");
  revalidatePath("/");
  return { ok: "Pagamento registrado." };
}
