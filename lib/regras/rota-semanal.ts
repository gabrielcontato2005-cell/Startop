/**
 * Regra do dono (25/12/2026): a entrega sai em rotas semanais por região e o dia da rota
 * só é confirmado pela equipe depois do pedido. O mesmo texto vale no catálogo e no robô.
 */
export const ROTA_SEMANAL = {
  /** antes de pedir */
  antes: "Nossas entregas são por rotas semanais: cada região tem o seu dia. Escolha o dia que prefere e, depois do pedido, a equipe confirma com você o dia da rota da sua região.",
  /** depois de pedir, enquanto a equipe não confirmou */
  depois: "Entregamos por rotas semanais, uma por região. A equipe vai confirmar com você, pelo WhatsApp, o dia da rota da sua região.",
} as const;
