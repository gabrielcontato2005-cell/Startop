// Horário da equipe (dito pelo dono em 22/12/2026): terça a domingo, no horário de funcionamento das Configurações.
// Segunda e as festas de fim de ano são folga (mesma regra de lib/regras/funcionamento.ts). O robô vende 24 h todo dia.
import { motivoSemEntrega, proximoDiaComEntrega } from "./funcionamento";
import { formatarData, hojeSP, minutos, somarDias } from "./horario";

function horaSP(agora: Date): string {
  return new Intl.DateTimeFormat("en-GB", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(agora);
}

/** A equipe está trabalhando agora? */
export function equipeTrabalhando(abertura: string, fechamento: string, agora: Date = new Date()): boolean {
  if (motivoSemEntrega(hojeSP(agora))) return false;
  const m = minutos(horaSP(agora));
  return m >= minutos(abertura) && m < minutos(fechamento);
}

/**
 * Quantos minutos o robô fica quieto depois de chamar a equipe: no máximo `horas`, e nunca depois do fechamento.
 * Fora do expediente é 0: não tem ninguém para assumir, então o robô continua atendendo.
 */
export function pausaAoChamarEquipe(abertura: string, fechamento: string, horas: number, agora: Date = new Date()): number {
  if (!equipeTrabalhando(abertura, fechamento, agora)) return 0;
  return Math.min(Math.max(horas, 1) * 60, minutos(fechamento) - minutos(horaSP(agora)));
}

/** Quando a equipe volta, em texto: "hoje às 08:00", "amanhã às 08:00", "terça (23/12) às 08:00". */
export function voltaDaEquipe(abertura: string, agora: Date = new Date()): string {
  const hoje = hojeSP(agora);
  const antesDeAbrir = minutos(horaSP(agora)) < minutos(abertura);
  const dia = proximoDiaComEntrega(antesDeAbrir ? hoje : somarDias(hoje, 1));
  const nome = dia === hoje ? "hoje" : dia === somarDias(hoje, 1) ? "amanhã" : `${DIAS[new Date(`${dia}T12:00:00Z`).getUTCDay()]} (${formatarData(dia).slice(0, 5)})`;
  return `${nome} às ${abertura}`;
}

const DIAS = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"];

/** Dias sem entrega nos próximos N dias, em texto: "22/12 (segunda-feira), 24/12 (véspera de Natal)". */
export function diasSemEntrega(proximos: number, agora: Date = new Date()): string {
  const hoje = hojeSP(agora);
  const lista: string[] = [];
  for (let i = 0; i <= proximos; i++) {
    const d = somarDias(hoje, i);
    const m = motivoSemEntrega(d);
    if (m) lista.push(`${formatarData(d).slice(0, 5)} (${m})`);
  }
  return lista.join(", ");
}
