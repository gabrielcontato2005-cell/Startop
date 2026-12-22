// Dias em que a equipe não entrega nem faz degustação (dito pelo dono em 21-22/12/2026): segundas, festas de fim de ano
// e feriados nacionais. Carnaval e feriados do estado e da cidade ficam de fora até ele confirmar.
// O robô e o catálogo continuam vendendo; só a data de entrega ou degustação não pode cair nesses dias.
import { somarDias } from "./horario";

const FESTAS: Record<string, string> = {
  "01-01": "Ano-Novo",
  "04-21": "Tiradentes",
  "05-01": "Dia do Trabalho",
  "09-07": "Independência",
  "10-12": "Nossa Senhora Aparecida",
  "11-02": "Finados",
  "11-15": "Proclamação da República",
  "11-20": "Consciência Negra",
  "12-24": "véspera de Natal",
  "12-25": "Natal",
  "12-31": "véspera de Ano-Novo",
};

/** Domingo de Páscoa (algoritmo de Meeus/Butcher), AAAA-MM-DD. */
export function pascoa(ano: number): string {
  const a = ano % 19, b = Math.floor(ano / 100), c = ano % 100;
  const d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const mes = Math.floor((h + l - 7 * m + 114) / 31), dia = ((h + l - 7 * m + 114) % 31) + 1;
  return `${ano}-${String(mes).padStart(2, "0")}-${String(dia).padStart(2, "0")}`;
}

/** Por que não tem entrega no dia (AAAA-MM-DD): "segunda-feira", "Natal"... null = dia normal. */
export function motivoSemEntrega(data: string): string | null {
  const festa = FESTAS[data.slice(5, 10)];
  if (festa) return festa;
  if (data.slice(0, 10) === somarDias(pascoa(Number(data.slice(0, 4))), -2)) return "Sexta-feira Santa";
  return new Date(`${data}T12:00:00Z`).getUTCDay() === 1 ? "segunda-feira" : null;
}

/** O próprio dia, se tiver entrega; senão o próximo que tiver. */
export function proximoDiaComEntrega(data: string): string {
  let d = data;
  while (motivoSemEntrega(d)) d = somarDias(d, 1);
  return d;
}
