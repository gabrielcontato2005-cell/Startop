// Mensagens que não precisam de IA (cada resposta da IA custa crédito): o aviso automático de pedido feito no
// catálogo e o agradecimento de despedida. Na dúvida devolve null e a IA responde.

const limpar = (t: string) =>
  t
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9 ]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const AGRADECIMENTO = "(?:muito )?(?:obrigad[oa]|obg|obgd|brigad[oa]|valeu|vlw|gratidao|agradeco)(?: (?:viu|mesmo|demais|amigo|amiga|gabriel|voce|vc|pela atencao))?";
const CORTESIA = "(?:ok|okay|blz|beleza|ta|ta bom|ta certo|certo|combinado|igualmente|pra voce tambem|para voce tambem|bom dia|boa tarde|boa noite|feliz natal|boas festas|feliz ano novo|tchau|ate mais)";
const SO_AGRADECEU = new RegExp(`^(?:${CORTESIA} )*(?:${AGRADECIMENTO}|igualmente|tchau|ate mais)(?: ${CORTESIA}| ${AGRADECIMENTO})*$`);

/** "ok obrigado", "igualmente", "valeu 👍": despedida, não tem o que responder. "ok" e "sim" sozinhos não entram: podem ser resposta. */
export function soAgradeceu(textos: (string | null)[]): boolean {
  const t = limpar(textos.map((x) => x ?? "").join(" "));
  return textos.length > 0 && textos.every((x) => !!x && !x.includes("?")) && t.length <= 80 && SO_AGRADECEU.test(t);
}

export type AvisoDePedido = { numero: number; codigo: string; alterado: boolean };

/** Mensagem pronta do catálogo (mensagemPedidoCatalogo), sem nada escrito a mais pelo cliente. */
export function avisoDePedido(texto: string | null): AvisoDePedido | null {
  const m = /^Olá! (Acabei de fazer|Alterei) o pedido nº (\d+) pelo catálogo\.[\s\S]*\/pedir\/p\/([A-Za-z0-9_-]+)$/.exec((texto ?? "").trim());
  return m ? { numero: Number(m[2]), codigo: m[3], alterado: m[1] === "Alterei" } : null;
}
