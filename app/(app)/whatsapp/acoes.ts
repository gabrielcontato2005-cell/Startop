"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { redirect } from "next/navigation";
import { consultar, consultarUm } from "@/lib/db";
import { ehUuid } from "@/lib/dados";
import { exigirDono, exigirEquipe } from "@/lib/sessao";
import { dataValida, hojeSP } from "@/lib/regras/horario";
import { primeiroNome } from "@/lib/regras/whatsapp";
import { enviarModelo } from "@/lib/whatsapp/api";
import { enviarDaEquipe, enviarESalvar, lerConfigWhatsapp, responderEsperando } from "@/lib/whatsapp/processar";

const ETAPAS = ["novo", "conversando", "interessado", "negociando", "fechou", "perdido", "nao_incomodar"];

/**
 * Resposta da equipe pela tela da conversa. O robô sai da conversa pelo tempo configurado.
 * `mensagemId` nasce no navegador e vira o id da mensagem: o mesmo envio repetido (toque duplo, internet ruim) não sai de novo.
 */
export async function responderManual(contatoId: string, mensagemId: string, textoBruto: string): Promise<{ erro: "janela" | "envio" | null }> {
  await exigirEquipe();
  const texto = String(textoBruto ?? "").trim().slice(0, 4000);
  if (!ehUuid(contatoId) || !ehUuid(mensagemId) || !texto) return { erro: "envio" };
  // antes de enviar: o robô já para, para não responder junto com a equipe
  const c = await consultarUm<{ whatsapp: string; wa_id: string | null }>(
    `update whatsapp_contatos set nao_lidas = 0, robo_pausado_ate = now() + make_interval(hours => (select pausa_equipe_horas from whatsapp_config limit 1))
      where id = $1 returning whatsapp, wa_id`,
    [contatoId],
  );
  if (!c) return { erro: "envio" };
  const [erro] = await Promise.all([
    enviarDaEquipe(mensagemId, contatoId, c.wa_id || c.whatsapp, texto),
    consultar(`update whatsapp_mensagens set respondida = true where contato_id = $1 and direcao = 'entrada' and not respondida`, [contatoId]),
  ]);
  return { erro: !erro ? null : /131047|24 ?h|re-engagement/i.test(erro) ? "janela" : "envio" };
}

/** Liga/desliga o robô só nesta conversa, ou tira a pausa. */
export async function mudarRoboConversa(dados: FormData) {
  await exigirEquipe();
  const id = String(dados.get("id") ?? "");
  const acao = String(dados.get("acao") ?? "");
  if (!ehUuid(id)) return;
  if (acao === "desligar") await consultar(`update whatsapp_contatos set robo_ativo = false where id = $1`, [id]);
  if (acao === "ligar") await consultar(`update whatsapp_contatos set robo_ativo = true, robo_pausado_ate = null where id = $1`, [id]);
  revalidatePath(`/whatsapp/${id}`);
  revalidatePath("/whatsapp");
}

export async function mudarEtapa(dados: FormData) {
  await exigirEquipe();
  const id = String(dados.get("id") ?? "");
  const etapa = String(dados.get("etapa") ?? "");
  if (!ehUuid(id) || !ETAPAS.includes(etapa)) return;
  await consultar(`update whatsapp_contatos set etapa = $2 where id = $1`, [id, etapa]);
  revalidatePath(`/whatsapp/${id}`);
  revalidatePath("/whatsapp");
}

export async function salvarConfigWhatsapp(dados: FormData) {
  await exigirDono();
  const saldoAntes = (await lerConfigWhatsapp()).ia_saldo_usd;
  const n = (k: string, min: number, max: number, padrao: number) => {
    const v = Number(dados.get(k));
    return Number.isFinite(v) ? Math.min(max, Math.max(min, Math.round(v))) : padrao;
  };
  const t = (k: string, max: number) => String(dados.get(k) ?? "").trim().slice(0, max);
  const modelos = t("followup_modelos", 500)
    .split(",")
    .map((m) => m.trim().toLowerCase().replace(/[^a-z0-9_]/g, ""))
    .filter(Boolean)
    .join(",");
  await consultar(
    `update whatsapp_config set robo_ligado = $1, followup_ligado = $2, followup_max = $3, followup_modelos = $4, modelo_formulario = $5,
            modelo_idioma = $6, pausa_equipe_horas = $7, modelo_ia = $8, instrucoes = $9, degustacao_ligada = $10, degustacao_regras = $11,
            emergencial_ligada = $12, emergencial_faixas = $13::jsonb, phone_number_id = nullif($14, ''),
            ia_saldo_usd = $15, ia_gasto_usd = case when $16 then 0 else ia_gasto_usd end,
            ia_aviso_pouco = case when $16 or $15 <> ia_saldo_usd then false else ia_aviso_pouco end,
            ia_aviso_acabou = case when $16 or $15 <> ia_saldo_usd then false else ia_aviso_acabou end,
            atualizado_em = now() where id`,
    [
      dados.get("robo_ligado") === "on",
      dados.get("followup_ligado") === "on",
      n("followup_max", 0, 365, 365),
      modelos,
      t("modelo_formulario", 100).toLowerCase().replace(/[^a-z0-9_]/g, ""),
      t("modelo_idioma", 10) || "pt_BR",
      n("pausa_equipe_horas", 0, 720, 12),
      t("modelo_ia", 60) || "claude-opus-5-5",
      t("instrucoes", 6000),
      dados.get("degustacao_ligada") === "on",
      t("degustacao_regras", 2000),
      dados.get("emergencial_ligada") === "on",
      JSON.stringify(
        [20, 50, 90, 99999].map((ate_km, i) => ({ ate_km, valor_centavos: Math.round(n(`emergencial_${i}`, 0, 5000, [60, 100, 150, 200][i]) * 100) })),
      ),
      t("phone_number_id", 40).replace(/\D/g, ""),
      (() => {
        const v = Number(String(dados.get("ia_saldo_usd") ?? "").replace(",", "."));
        return Number.isFinite(v) ? Math.min(100000, Math.max(0, Math.round(v * 100) / 100)) : 5;
      })(),
      dados.get("ia_zerar") === "on",
    ],
  );
  revalidatePath("/whatsapp");
  // saldo novo na IA: responde sozinho quem ficou esperando
  if (dados.get("ia_zerar") === "on" || (await lerConfigWhatsapp()).ia_saldo_usd !== saldoAntes) {
    after(() => responderEsperando());
    redirect("/whatsapp/config?respondendo=1");
  }
  redirect("/whatsapp/config?salvo=1");
}

/** Depois de pôr saldo novo na IA: o robô responde quem escreveu nas últimas 23 h e ficou sem resposta. */
export async function responderQuemEspera() {
  await exigirDono();
  after(() => responderEsperando());
  redirect("/whatsapp/config?respondendo=1");
}

/** Reabre conversa com mais de 24 h: manda um modelo aprovado (a Meta cobra por mensagem de marketing). */
export async function enviarModeloManual(dados: FormData) {
  await exigirEquipe();
  const id = String(dados.get("id") ?? "");
  const modelo = String(dados.get("modelo") ?? "").toLowerCase().replace(/[^a-z0-9_]/g, "");
  if (!ehUuid(id) || !modelo) return;
  const c = await consultarUm<{ whatsapp: string; wa_id: string | null; nome: string | null }>(
    `select whatsapp, wa_id, coalesce(nome, nome_perfil) as nome from whatsapp_contatos where id = $1`,
    [id],
  );
  if (!c) return;
  const cfg = await lerConfigWhatsapp();
  let waId: string | null = null;
  let erro: string | null = null;
  try {
    waId = await enviarModelo(c.wa_id || c.whatsapp, modelo, cfg.modelo_idioma, [primeiroNome(c.nome)]);
  } catch (e) {
    erro = (e as Error).message;
  }
  await consultar(
    `insert into whatsapp_mensagens (contato_id, direcao, autor, tipo, texto, wa_id, status, erro, respondida)
     values ($1, 'saida', 'equipe', 'template', $2, $3, $4, $5, true)`,
    [id, `[mensagem automática de retomada da conversa (modelo ${modelo})]`, waId, waId ? "sent" : "failed", erro],
  );
  if (waId) await consultar(`update whatsapp_contatos set ultima_saida_em = now() where id = $1`, [id]);
  revalidatePath(`/whatsapp/${id}`);
  if (erro) redirect(`/whatsapp/${id}?erro=envio`);
}

const NOME_PERIODO: Record<string, string> = { manha: "de manhã", tarde: "à tarde" };

/** Agenda (com o dia escolhido pela equipe), marca como feita ou cancela a degustação. Ao agendar, o cliente recebe a mensagem (se a janela de 24 h estiver aberta). */
export async function mudarDegustacao(dados: FormData) {
  await exigirEquipe();
  const id = String(dados.get("id") ?? "");
  const status = String(dados.get("status") ?? "");
  const hora = String(dados.get("hora") ?? "").trim().slice(0, 20);
  if (!ehUuid(id) || !["pedida", "confirmada", "feita", "cancelada"].includes(status)) return;
  const data = String(dados.get("data") ?? "");
  const periodo = String(dados.get("periodo") ?? "");
  // sem dia não dá para confirmar
  if (status === "confirmada" && (!dataValida(data) || data < hojeSP() || !(periodo in NOME_PERIODO))) return;
  const d = await consultarUm<{ contato_id: string | null; data: string; periodo: string; whatsapp: string; wa_id: string | null; nome: string | null; janela: boolean }>(
    `update degustacoes g set status = $2, data = coalesce(nullif($4, '')::date, g.data), periodo = coalesce(nullif($5, ''), g.periodo), observacoes = case when $3 = '' then g.observacoes else concat_ws(' · ', g.observacoes, 'Horário: ' || $3) end
      from (select 1) x where g.id = $1
      returning g.contato_id, g.data, g.periodo, g.whatsapp,
        (select wa_id from whatsapp_contatos w where w.id = g.contato_id) as wa_id, g.nome,
        coalesce((select ultima_entrada_em > now() - interval '24 hours' from whatsapp_contatos w where w.id = g.contato_id), false) as janela`,
    [id, status, hora, status === "confirmada" ? data : "", status === "confirmada" ? periodo : ""],
  );
  if (d && status === "confirmada" && d.contato_id && d.janela) {
    const [, m, dia] = d.data.split("-");
    const quando = `${dia}/${m}${hora ? ` às ${hora}` : ` ${NOME_PERIODO[d.periodo] ?? ""}`}`;
    await enviarESalvar(
      d.contato_id,
      d.wa_id || d.whatsapp,
      `${d.nome ? `${primeiroNome(d.nome)}, ` : ""}sua degustação StarTop está confirmada para ${quando} ✅\n\nA gente leva o açaí e o sorvete para você provar aí na loja. Qualquer mudança é só avisar por aqui.`,
      "equipe",
    ).catch((e) => console.error("degustação confirmação", e));
  }
  revalidatePath("/whatsapp/degustacoes");
}

/** A equipe resolveu a reclamação: o contato volta para o follow-up. */
export async function resolverReclamacao(dados: FormData) {
  await exigirEquipe();
  const id = String(dados.get("id") ?? "");
  if (!ehUuid(id)) return;
  await consultar(`update whatsapp_contatos set reclamacao_aberta = false where id = $1`, [id]);
  await consultar(`update whatsapp_feedbacks set resolvido_em = now() where contato_id = $1 and tipo = 'reclamacao' and resolvido_em is null`, [id]);
  revalidatePath(`/whatsapp/${id}`);
  revalidatePath("/whatsapp/feedbacks");
}
