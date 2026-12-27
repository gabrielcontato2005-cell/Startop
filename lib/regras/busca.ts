const COM_ACENTO = "áàâãäéèêëíìîïóòôõöúùûüçñ";
const SEM_ACENTO = "aaaaaeeeeiiiiooooouuuucn";

/** O que a pessoa digitou, em palavras sem acento e minúsculas: "Açaí  Bia" vira ["acai", "bia"]. */
export function palavrasDaBusca(texto: string): string[] {
  return texto
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 8);
}

/** Mesmo tratamento no banco, para comparar com palavrasDaBusca. */
export const semAcentoSql = (expressao: string) => `translate(lower(${expressao}), '${COM_ACENTO}', '${SEM_ACENTO}')`;

/** Número do pedido ou telefone digitado (com espaço, traço ou parênteses). Vazio se tiver letra. */
export const digitosDaBusca = (texto: string) => (/^[\d\s()+.-]+$/.test(texto) ? texto.replace(/\D/g, "") : "");
