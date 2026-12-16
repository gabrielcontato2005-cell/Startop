import { lerCatalogo, lerConfig, lerRegras } from "@/lib/dados";
import { configAtacado } from "@/lib/leads-config";
import { fotoDaCaixa } from "@/lib/regras/catalogo";
import { hojeSP } from "@/lib/regras/horario";
import Catalogo, { type ItemCatalogo } from "./catalogo";

// Catálogo público: o cliente escolhe os sabores e faz o pedido, que entra no sistema como "novo".
// Não exige login (ver proxy.ts) e só mostra nome e preço de venda: custo e estoque ficam no servidor.
export const dynamic = "force-dynamic";

export default async function Pedir() {
  const [catalogo, regras, cfg] = await Promise.all([lerCatalogo(true), lerRegras(), lerConfig()]);
  // dentro de cada linha, os sabores com foto real aparecem primeiro
  const comFoto = (l: string, f: string | null) => `${l}|${f ? 0 : 1}`;
  const ordenado = [...catalogo].sort((a, b) =>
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
      itens={itens}
      regras={regras.filter((r) => r.ativa).map(({ linha_ids, tamanho_litros, qtd_minima, tipo, valor, aplica_em, ativa, nome }) => ({ linha_ids, tamanho_litros, qtd_minima, tipo, valor, aplica_em, ativa, nome }))}
      cartaoPct={cfg.cartao_acrescimo_pct}
      hoje={hojeSP()}
      whatsapp={cfg.fabrica_whatsapp ?? configAtacado.whatsapp}
      horario={`${cfg.horario_abertura} às ${cfg.horario_fechamento}`}
    />
  );
}
