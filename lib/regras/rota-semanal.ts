import { regiaoDePreco } from "./preco-regiao";
import { regiaoDoEndereco, type RegiaoId } from "./regioes";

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
  semData: "Faça seu pedido agora: juntamos os pedidos da sua região para montar a rota e entregar o mais rápido possível. A equipe avisa o dia da entrega pelo WhatsApp, com 1 dia de antecedência.",
  semDataDepois: "Seu pedido já está na próxima rota da sua região. Estamos juntando os pedidos daí para entregar o mais rápido possível, e a equipe avisa o dia pelo WhatsApp, com 1 dia de antecedência.",
} as const;

/**
 * Regra do dono (27/12/2026): nas regiões de rota longa (Angra e Paraty, Paracambi e vizinhas) o cliente faz o pedido sem data de
 * entrega. A equipe junta os pedidos, monta a rota e combina o dia depois.
 */
export function semDataNoPedido(e: { cidade?: string | null; bairro?: string | null }): boolean {
  return regiaoDePreco(e) != null;
}

/**
 * Regra do dono (27/12/2026): a rota só sai quando os pedidos da região somam esta quantidade de caixas, de 1 cliente ou de vários.
 * Não é pedido mínimo do cliente. Ele só definiu o número de Angra (Paraty vai na mesma rota); região nova entra aqui.
 */
export const MINIMOS_DE_ROTA: { regioes: RegiaoId[]; lugar: string; caixas: number }[] = [{ regioes: ["angra", "paraty"], lugar: "Angra e Paraty", caixas: 100 }];

/**
 * Rota que a equipe está montando nesta semana (pedido do dono, 27/12/2026). Passado o último dia, o robô e o botão de aviso
 * param sozinhos. Para uma rota nova: trocar o prazo e o nome do modelo (o nome também marca quem já recebeu).
 */
export const ROTA_DA_SEMANA = {
  regioes: ["angra", "paraty"] as RegiaoId[],
  lugar: "Angra e Paraty",
  ate: "2027-01-03",
  modelo: "rota_angra_paraty_jan27",
  corpo:
    "Oi, {{1}}! Esta semana estamos montando uma rota para Angra e Paraty. Você já pode deixar seu pedido, e com 1 dia de antecedência entramos em contato para avisar da entrega. Quer que eu monte seu pedido?",
} as const;

export function rotaDaSemanaAberta(hoje: string): boolean {
  return hoje <= ROTA_DA_SEMANA.ate;
}

export function naRotaDaSemana(e: { cidade?: string | null; bairro?: string | null }): boolean {
  const regiao = regiaoDoEndereco(e);
  return regiao != null && ROTA_DA_SEMANA.regioes.includes(regiao);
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
