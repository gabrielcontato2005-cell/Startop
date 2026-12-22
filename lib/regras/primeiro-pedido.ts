/**
 * Promoção do 1º pedido (regra do gabriel, 22/12/2026): quem faz o primeiro pedido COM ENTREGA e 30 caixas ou mais
 * ganha R$ 40 a menos no TOTAL do pedido, somado ao desconto padrão do açaí (compensa a taxa de entrega; retirada não entra).
 * Só vale uma vez por loja: se o WhatsApp ou o endereço já tiveram pedido, não entra.
 * Para mudar o valor ou a quantidade, troque só estas duas constantes.
 */
export const PRIMEIRO_PEDIDO = {
  minimo_caixas: 30,
  desconto_centavos: 4000,
  /** pedidos feitos antes disto não ganham o desconto, nem se o cliente alterar (decisão dele) */
  desde: "2026-12-22T01:53:00Z",
} as const;

/** Desconto do 1º pedido para esta quantidade de caixas (0 quando não alcança ou não tem direito). */
export function descontoPrimeiroPedido(totalCaixas: number, temDireito: boolean, entrega: boolean): number {
  return temDireito && entrega && totalCaixas >= PRIMEIRO_PEDIDO.minimo_caixas ? PRIMEIRO_PEDIDO.desconto_centavos : 0;
}

/**
 * A equipe editou um pedido que já tinha o desconto do 1º pedido: ele continua, a não ser que o pedido saia da regra
 * (virou retirada, ficou abaixo das 30 caixas ou virou fiado).
 */
export function descontoPedidoNaEdicao(descontoAntes: number, totalCaixas: number, entrega: boolean, fiado: boolean): number {
  return !fiado && descontoPrimeiroPedido(totalCaixas, descontoAntes > 0, entrega) > 0 ? descontoAntes : 0;
}

const TIPOS_DE_VIA = /^(rua|r|avenida|av|estrada|estr|est|travessa|tv|trav|rodovia|rod|alameda|al|praca|pca|pc|largo|lg|beco|servidao|via|caminho)\b\s*/;

/** Rua sem acento, caixa, pontuação, "Rua/Av./Estrada" e espaços: "Av. Brasil" e "avenida brasil" viram "brasil". */
export function normalizarRua(rua: string | null | undefined): string {
  const s = (rua ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return s.replace(TIPOS_DE_VIA, "").replace(/\b(de|da|do|das|dos|e)\b/g, "").replace(/\s+/g, "");
}

/** Só os dígitos do número da casa e o complemento sem espaços ("12 A", "12-a" e "12a" são iguais). */
export function normalizarNumero(numero: string | null | undefined): string {
  return (numero ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/^(n|no|num|numero)\b\.?\s*/, "")
    .replace(/[^a-z0-9]/g, "");
}

export type Endereco = { cep?: string | null; logradouro?: string | null; numero?: string | null };

/** Mesmo endereço: mesma rua e número (normalizados), ou mesmo CEP e número. Sem rua e sem CEP nunca bate. */
export function mesmoEndereco(a: Endereco, b: Endereco): boolean {
  const na = normalizarNumero(a.numero);
  const nb = normalizarNumero(b.numero);
  if (na !== nb) return false;
  const ra = normalizarRua(a.logradouro);
  const rb = normalizarRua(b.logradouro);
  if (ra && rb && ra === rb) return true;
  const ca = (a.cep ?? "").replace(/\D/g, "");
  const cb = (b.cep ?? "").replace(/\D/g, "");
  return ca.length === 8 && ca === cb && !!na;
}
