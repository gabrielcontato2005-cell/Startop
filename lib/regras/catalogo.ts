// Regras do catálogo de pedidos do cliente (/pedir). Funções puras: a tela e o servidor usam as mesmas.
import { formatarReais } from "./dinheiro";
import { formatarData } from "./horario";
import type { Origem } from "./lead";
import type { OrigemVenda } from "./pedido";

const LETRAS = "abcdefghjkmnpqrstuvwxyz23456789";

/** Código do link de acompanhamento: 10 caracteres sem letras que confundem (l, i, o, 0, 1). */
export function gerarCodigo(aleatorio: (n: number) => Uint8Array): string {
  return [...aleatorio(10)].map((b) => LETRAS[b % LETRAS.length]).join("");
}

export function ehCodigo(texto: unknown): texto is string {
  return typeof texto === "string" && /^[a-z2-9]{10}$/.test(texto);
}

/** Veio de anúncio (UTM de tráfego pago ou clique da Meta)? */
export function veioDeAnuncio(o: Origem): boolean {
  const meio = (o.utm_medium ?? "").toLowerCase();
  const fonte = (o.utm_source ?? "").toLowerCase();
  return Boolean(o.fbclid) || /^(paid|cpc|ppc|ads?|pago|trafego)/.test(meio) || (/^(fb|facebook|ig|instagram|meta)$/.test(fonte) && Boolean(o.utm_campaign));
}

/**
 * Origem da venda de um pedido do catálogo, para a Sala de tráfego e os relatórios.
 * Cliente que já comprava = recorrente (mesmo vindo de anúncio: o tráfego não trouxe esse cliente).
 * Cliente novo vindo de anúncio = tráfego. Cliente novo sem anúncio fica sem marca: a equipe marca ao confirmar.
 */
export function origemDoPedidoCatalogo(o: Origem, jaComprava: boolean): OrigemVenda | null {
  if (jaComprava) return "recorrente";
  if (veioDeAnuncio(o)) return "trafego";
  return null;
}

export const ETAPAS_ENTREGA = ["novo", "confirmado", "separado", "saiu_para_entrega", "entregue"] as const;
export const ETAPAS_RETIRADA = ["novo", "confirmado", "separado", "aguardando_retirada", "entregue"] as const;

export const NOME_ETAPA: Record<string, string> = {
  novo: "Pedido recebido",
  confirmado: "Pedido confirmado",
  separado: "Pedido separado",
  saiu_para_entrega: "Saiu para entrega",
  aguardando_retirada: "Pronto para retirar",
  entregue: "Entregue",
  cancelado: "Cancelado",
};

/** Etapas da linha do tempo do acompanhamento e até onde o pedido chegou (-1 = cancelado). */
export function linhaDoTempo(status: string, tipo: string): { etapas: readonly string[]; atual: number } {
  const etapas = tipo === "retirada" ? ETAPAS_RETIRADA : ETAPAS_ENTREGA;
  if (status === "cancelado") return { etapas, atual: -1 };
  const i = etapas.indexOf(status as never);
  return { etapas, atual: status === "entregue" ? etapas.length - 1 : Math.max(0, i) };
}

export type ItemMensagem = { nome: string; quantidade: number };

/** Mensagem que o cliente manda no WhatsApp da distribuidora depois de pedir. */
export function mensagemPedidoCatalogo(d: {
  numero: number;
  loja: string;
  itens: ItemMensagem[];
  tipo: string;
  /** null = o cliente pediu sem data (a equipe combina) */
  data: string | null;
  pagamento: string;
  total_centavos: number;
  link: string;
}): string {
  const pagamento = { pix: "Pix", dinheiro: "Dinheiro", cartao_credito: "Cartão" }[d.pagamento] ?? d.pagamento;
  return [
    `Olá! Acabei de fazer o pedido nº ${d.numero} pelo catálogo.`,
    `Loja: ${d.loja}`,
    "",
    ...d.itens.map((i) => `• ${i.quantidade}x ${i.nome}`),
    "",
    `${d.tipo === "retirada" ? "Retirada" : "Entrega"} ${d.data ? `em ${formatarData(d.data)}` : "com dia a combinar"} · ${pagamento}`,
    `Total estimado: ${formatarReais(d.total_centavos)}`,
    `Acompanhar: ${d.link}`,
  ].join("\n");
}

/**
 * Foto da caixa da linha, usada quando o sabor ainda não tem foto própria (arquivos em public/catalogo).
 * Outros produtos (leite em pó, colheres) ficam sem foto.
 */
export function fotoDaCaixa(p: { linha: string; sabor: string; categoria: string }): string | null {
  const linha = p.linha.toLowerCase();
  const sabor = p.sabor.toLowerCase();
  if (p.categoria === "outros") return null;
  if (sabor.includes("tapioca")) return "/catalogo/caixa-tapioca.jpg";
  if (linha.includes("americano") || sabor === "creme americano") return "/catalogo/caixa-creme-americano.jpg";
  if (linha.includes("mesclado")) return "/catalogo/caixa-acai-mesclado.jpg";
  if (linha.includes("gourmet")) return "/catalogo/caixa-acai-gourmet.jpg";
  if (p.categoria === "acai") return "/catalogo/caixa-acai-tradicional.jpg";
  if (linha.includes("premium")) return "/catalogo/caixa-sorvete-premium.jpg";
  return "/catalogo/caixa-sorvete-tradicional.jpg";
}

/** Endereço de incorporação de um reel/post do Instagram; null se o vídeo não for do Instagram. */
export function embedInstagram(url: string | null | undefined): string | null {
  const m = url?.match(/^https:\/\/www\.instagram\.com\/(?:[\w.]+\/)?(reel|p)\/([\w-]+)\/?/);
  return m ? `https://www.instagram.com/${m[1]}/${m[2]}/embed/` : null;
}
