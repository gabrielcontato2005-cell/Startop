import { formatarReais } from "./dinheiro";

// Regras puras do pedido que o robô lança pela conversa.

/** Código curto do produto que o robô vê no catálogo e devolve no pedido. */
export const codigoDoProduto = (id: string) => id.replace(/-/g, "").slice(0, 6).toLowerCase();

/** O cliente viu este total em alguma mensagem nossa? Aceita "R$ 488,00", "R$ 488" e "R$488". */
export function totalFoiMostrado(totalCentavos: number, mensagens: (string | null)[]): boolean {
  const semEspaco = (t: string) => t.replace(/\s/g, "");
  const cheio = semEspaco(formatarReais(totalCentavos));
  const valores = [cheio, ...(cheio.endsWith(",00") ? [cheio.slice(0, -3)] : [])];
  return mensagens.some((m) =>
    valores.some((v) => {
      const texto = semEspaco(m ?? "");
      for (let i = texto.indexOf(v); i >= 0; i = texto.indexOf(v, i + 1)) {
        // "R$ 48" não vale por "R$ 488" nem "R$ 488" por "R$ 488,50"
        if (!/^(\d|[.,]\d)/.test(texto.slice(i + v.length))) return true;
      }
      return false;
    }),
  );
}
