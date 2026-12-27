import { redirect } from "next/navigation";
import { lerCatalogo, lerConfig, lerRegras } from "@/lib/dados";
import { consultar, consultarUm } from "@/lib/db";
import { configAtacado } from "@/lib/leads-config";
import { ehCodigo, fotoDaCaixa } from "@/lib/regras/catalogo";
import { pedidoMinimo, taxaAbaixoDoMinimo, taxaEntregaSugerida } from "@/lib/regras/entrega";
import { hojeSP } from "@/lib/regras/horario";
import { PRECO_ANGRA_PARATY, pagaPrecoDaRegiao } from "@/lib/regras/preco-regiao";
import { semDataNoPedido } from "@/lib/regras/rota-semanal";
import Catalogo, { type Edicao, type ItemCatalogo } from "./catalogo";

// Tela do catálogo público (/pedir e /pedir/angra): o cliente escolhe os sabores e faz o pedido, que entra no sistema como "novo".
// Não exige login (ver proxy.ts) e só mostra nome e preço de venda: custo e estoque ficam no servidor.
/** /pedir?editar=<código>: o cliente corrige o pedido enquanto a equipe ainda não confirmou. */
async function lerEdicao(codigo: string | undefined): Promise<Edicao | null> {
  if (!codigo || !ehCodigo(codigo)) return null;
  const p = await consultarUm<{ id: string; numero: number; status: string; loja: string; tipo: Edicao["tipo"]; pagamento: Edicao["pagamento"]; data: string; distancia_km: number | null; bairro: string | null; cidade: string | null; depois_da_regra: boolean }>(
    `select p.id, p.numero, p.status, c.nome_loja as loja, p.tipo, p.forma_pagamento as pagamento, p.data_agendada::text as data, c.distancia_km::float8 as distancia_km, c.bairro, c.cidade, p.criado_em >= $2::timestamptz as depois_da_regra
       from pedidos p join clientes c on c.id = p.cliente_id where p.codigo_acompanhamento = $1 and p.canal = 'catalogo'`,
    [codigo, PRECO_ANGRA_PARATY.desde],
  );
  if (!p) return null;
  if (p.status !== "novo") redirect(`/pedir/p/${codigo}`);
  const itens = await consultar<{ produto_id: string; quantidade: number }>(`select produto_id, quantidade from itens_pedido where pedido_id = $1`, [p.id]);
  return {
    codigo,
    numero: Number(p.numero),
    loja: p.loja,
    tipo: p.tipo,
    pagamento: p.pagamento,
    data: p.data,
    sem_data: semDataNoPedido(p),
    preco_regiao: p.depois_da_regra && pagaPrecoDaRegiao(p, p.distancia_km),
    distancia_km: p.distancia_km == null ? null : Number(p.distancia_km),
    itens: Object.fromEntries(itens.map((i) => [i.produto_id, Number(i.quantidade)])),
  };
}

export default async function TelaCatalogo({ editar, abaRegiao = false }: { editar?: string | string[]; abaRegiao?: boolean }) {
  const [catalogo, regras, cfg, editando] = await Promise.all([
    lerCatalogo(true),
    lerRegras(),
    lerConfig(),
    lerEdicao(typeof editar === "string" ? editar : undefined),
  ]);
  // dentro de cada linha, os sabores com foto real aparecem primeiro
  const comFoto = (l: string, f: string | null) => `${l}|${f ? 0 : 1}`;
  // leite em pó e colheres saíram do catálogo do cliente (pedido do gabriel, 17/12); continuam no sistema.
  // Só aparecem se o pedido que o cliente está alterando já tiver algum deles.
  const doCliente = catalogo.filter((p) => p.categoria !== "outros" || (editando?.itens[p.id] ?? 0) > 0);
  const ordenado = [...doCliente].sort((a, b) =>
    a.linha === b.linha ? comFoto(a.linha, a.foto_url).localeCompare(comFoto(b.linha, b.foto_url)) : 0,
  );
  const itens: ItemCatalogo[] = ordenado.map((p) => ({
    id: p.id,
    sabor: p.sabor,
    nome: p.nome,
    linha: p.linha,
    linha_id: p.linha_id,
    categoria: p.categoria,
    tamanho_litros: p.tamanho_litros,
    preco_centavos: p.preco_centavos,
    foto: p.foto_url ?? fotoDaCaixa(p),
    foto_propria: Boolean(p.foto_url),
    video: p.video_url,
  }));
  return (
    <Catalogo
      key={editando?.codigo ?? "novo"}
      itens={itens}
      regras={regras.filter((r) => r.ativa).map(({ linha_ids, tamanho_litros, qtd_minima, tipo, valor, aplica_em, ativa, nome }) => ({ linha_ids, tamanho_litros, qtd_minima, tipo, valor, aplica_em, ativa, nome }))}
      cartaoPct={cfg.cartao_acrescimo_pct}
      hoje={hojeSP()}
      whatsapp={cfg.fabrica_whatsapp ?? configAtacado.whatsapp}
      horario={`${cfg.horario_abertura} às ${cfg.horario_fechamento}`}
      enderecoLoja={cfg.fabrica_endereco}
      abaRegiao={abaRegiao}
      editando={
        editando && {
          ...editando,
          taxa_centavos: editando.tipo === "entrega" && editando.distancia_km != null ? taxaEntregaSugerida(editando.distancia_km, cfg) : null,
          taxa_abaixo_centavos: editando.tipo === "entrega" ? taxaAbaixoDoMinimo(editando.distancia_km ?? null, cfg) : null,
          minimo: editando.tipo === "entrega" ? pedidoMinimo(editando.distancia_km ?? null, cfg) : null,
        }
      }
    />
  );
}
