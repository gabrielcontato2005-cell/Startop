import "server-only";
import { CHEFE_DE_ROTAS, HORARIO_EQUIPE } from "@/lib/contatos-equipe";
import { consultar, consultarUm } from "@/lib/db";
import { formatarData } from "@/lib/regras/horario";
import { diaACombinar, ROTA_SEMANAL } from "@/lib/regras/rota-semanal";
import { avisoDePedido, soAgradeceu } from "@/lib/regras/resposta-pronta";
import { primeiroNome } from "@/lib/regras/whatsapp";

export const DESPEDIDA = "Por nada! Quando precisar, é só me chamar aqui 😊";

/**
 * Resposta sem IA para o que é automático. null = a IA responde; texto null = não precisa responder nada.
 */
export async function respostaPronta(
  c: { id: string; nome: string | null; nome_perfil: string | null; lead_atacado_id: string | null },
  pendentes: { tipo: string; texto: string | null }[],
): Promise<{ texto: string | null } | null> {
  if (!pendentes.length || pendentes.some((p) => p.tipo !== "text")) return null;

  if (soAgradeceu(pendentes.map((p) => p.texto))) {
    const ultima = await consultarUm<{ texto: string | null }>(
      `select texto from whatsapp_mensagens where contato_id = $1 and direcao = 'saida' order by criado_em desc limit 1`,
      [c.id],
    );
    return { texto: ultima?.texto === DESPEDIDA ? null : DESPEDIDA };
  }

  const avisos = pendentes.map((p) => avisoDePedido(p.texto));
  const ultimo = avisos.at(-1);
  if (!ultimo || avisos.some((a) => !a)) return null;
  const p = await consultarUm<{ numero: number; tipo: string; data: string; status: string; observacoes: string | null }>(
    `select numero, tipo, data_agendada as data, status, observacoes from pedidos where numero = $1 and codigo_acompanhamento = $2 and status <> 'cancelado'`,
    [ultimo.numero, ultimo.codigo],
  );
  if (!p) return null;
  await consultar(`update whatsapp_contatos set etapa = 'fechou' where id = $1`, [c.id]);
  if (c.lead_atacado_id) await consultar(`update leads_atacado set status = 'fechado' where id = $1`, [c.lead_atacado_id]);
  const semData = diaACombinar(p);
  const nome = primeiroNome(c.nome || c.nome_perfil);
  const quem = nome === "tudo bem" ? "" : `, ${nome}`;
  return {
    texto:
      `${ultimo.alterado ? `Vi a alteração no pedido nº ${p.numero}` : `Recebi seu pedido nº ${p.numero}`}${quem}! ✅ ` +
      `${p.tipo === "retirada" ? "Retirada" : "Entrega"} ${semData ? "com dia a combinar" : `pedida para ${formatarData(p.data)}`}.${p.status !== "novo" ? "" : p.tipo === "retirada" ? " A equipe confere e confirma com você." : `\n🚚 ${semData ? ROTA_SEMANAL.semDataDepois : ROTA_SEMANAL.depois}`}\n` +
      `Dúvida sobre a entrega: ${CHEFE_DE_ROTAS.nome}, ${CHEFE_DE_ROTAS.papel}, ${CHEFE_DE_ROTAS.telefone}, de ${HORARIO_EQUIPE}.`,
  };
}
