// Dias em que a equipe não entrega nem faz degustação (dito pelo dono em 21/12/2026): segundas e festas de fim de ano.
// O robô e o catálogo continuam vendendo; só a data de entrega ou degustação não pode cair nesses dias.
import { somarDias } from "./horario";

const FESTAS: Record<string, string> = { "12-24": "véspera de Natal", "12-25": "Natal", "12-31": "véspera de Ano-Novo", "01-01": "Ano-Novo" };

/** Por que não tem entrega no dia (AAAA-MM-DD): "segunda-feira", "Natal"... null = dia normal. */
export function motivoSemEntrega(data: string): string | null {
  const festa = FESTAS[data.slice(5, 10)];
  if (festa) return festa;
  return new Date(`${data}T12:00:00Z`).getUTCDay() === 1 ? "segunda-feira" : null;
}

/** O próprio dia, se tiver entrega; senão o próximo que tiver. */
export function proximoDiaComEntrega(data: string): string {
  let d = data;
  while (motivoSemEntrega(d)) d = somarDias(d, 1);
  return d;
}
