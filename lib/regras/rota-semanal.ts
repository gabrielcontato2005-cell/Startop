import { regiaoDoEndereco } from "./regioes";

/**
 * Regra do dono (25/12/2026): a entrega sai em rotas semanais por região e o dia da rota
 * só é confirmado pela equipe depois do pedido. O mesmo texto vale no catálogo e no robô.
 */
export const ROTA_SEMANAL = {
  /** antes de pedir */
  antes: "Nossas entregas são por rotas semanais: cada região tem o seu dia. Escolha o dia que prefere e, depois do pedido, a equipe confirma com você o dia da rota da sua região.",
  /** depois de pedir, enquanto a equipe não confirmou */
  depois: "Entregamos por rotas semanais, uma por região. A equipe vai confirmar com você, pelo WhatsApp, o dia da rota da sua região.",
  /** região em que o cliente pede sem data (semDataNoPedido) */
  semData: "Faça seu pedido agora e garanta seu lugar na próxima rota. Depois do pedido, a equipe combina com você, pelo WhatsApp, o dia da entrega.",
  semDataDepois: "Seu pedido já está na fila da próxima rota da sua região. A equipe combina com você, pelo WhatsApp, o dia da entrega.",
} as const;

/** Regra do dono (27/12/2026): em Angra o cliente faz o pedido sem data de entrega; a equipe combina o dia depois. */
export function semDataNoPedido(e: { cidade?: string | null; bairro?: string | null }): boolean {
  return regiaoDoEndereco(e) === "angra";
}

/**
 * Começo da linha que marca, na observação do pedido, que o cliente pediu sem data. O pedido guarda um dia provisório
 * (o banco exige), que só a equipe vê: enquanto está "novo", o cliente lê "a combinar".
 */
export const DIA_A_COMBINAR = "📅 Dia a combinar";
export const NOTA_DIA_A_COMBINAR = `${DIA_A_COMBINAR}: o cliente pediu sem data e o dia deste pedido é provisório. Combine o dia da rota com ele e ajuste a data antes de confirmar.`;

export function diaACombinar(p: { tipo: string; status: string; observacoes: string | null }): boolean {
  return p.tipo === "entrega" && p.status === "novo" && (p.observacoes ?? "").split("\n").some((l) => l.startsWith(DIA_A_COMBINAR));
}
