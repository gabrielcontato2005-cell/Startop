"use server";

import { revalidatePath } from "next/cache";
import { consultar, consultarUm } from "@/lib/db";
import { dividirResposta } from "@/lib/regras/whatsapp";
import { exigirDono } from "@/lib/sessao";
import { lerConfigWhatsapp, lerHistorico } from "@/lib/whatsapp/processar";
import { transcreverAudio, transcricaoConfigurada } from "@/lib/whatsapp/transcrever";
import { iaConfigurada, responder, type Contato } from "@/lib/whatsapp/vendedor";

import { NUMERO_SIMULACAO } from "./numero";

// Simulador do vendedor: a mesma IA, o mesmo prompt e as mesmas ferramentas do WhatsApp, mas nada sai pela Meta.

async function contatoSimulacao(origem: string): Promise<Contato> {
  const c = await consultarUm<Contato>(
    `insert into whatsapp_contatos (whatsapp, nome, origem, etapa, robo_ativo, observacoes)
     values ($1, '🧪 Simulação', $2, 'conversando', false, null)
     on conflict (whatsapp) do update set robo_ativo = false
     returning id, whatsapp, nome, nome_perfil, loja, cidade, etapa, origem, observacoes, followups_enviados, lead_atacado_id`,
    [NUMERO_SIMULACAO, origem],
  );
  return c!;
}

export async function enviarSimulacao(dados: FormData) {
  await exigirDono();
  const origem = ["whatsapp", "formulario", "anuncio"].includes(String(dados.get("origem"))) ? String(dados.get("origem")) : "anuncio";
  let texto = String(dados.get("texto") ?? "").trim().slice(0, 4000);
  let tipo = "text";
  const audio = dados.get("audio");
  if (audio instanceof File && audio.size > 0) {
    tipo = "audio";
    let t = "[áudio que não deu para ouvir: peça para repetir ou escrever]";
    if (transcricaoConfigurada() && audio.size < 20_000_000) {
      try {
        const transcrito = await transcreverAudio(Buffer.from(await audio.arrayBuffer()), audio.type || "audio/ogg");
        if (transcrito) t = `[áudio] ${transcrito}`;
      } catch (e) {
        t = `[áudio: a transcrição falhou: ${(e as Error).message.slice(0, 120)}]`;
      }
    }
    texto = texto ? `${t}\n${texto}` : t;
  }
  if (!texto) return;

  const c = await contatoSimulacao(origem);
  // clique duplo no botão: a mesma mensagem não gera duas respostas
  const repetida = await consultarUm(
    `select 1 from whatsapp_mensagens where contato_id = $1 and direcao = 'entrada' and texto = $2 and criado_em > now() - interval '30 seconds'`,
    [c.id, texto],
  );
  if (repetida) return;
  await consultar(
    `insert into whatsapp_mensagens (contato_id, direcao, autor, tipo, texto, respondida) values ($1, 'entrada', 'cliente', $2, $3, true)`,
    [c.id, tipo, texto],
  );
  await consultar(`update whatsapp_contatos set ultima_entrada_em = now() where id = $1`, [c.id]);

  if (!iaConfigurada()) {
    await consultar(
      `insert into whatsapp_mensagens (contato_id, direcao, autor, tipo, texto, status, erro, respondida) values ($1, 'saida', 'robo', 'text', null, 'failed', 'ANTHROPIC_API_KEY não está na Vercel', true)`,
      [c.id],
    );
    revalidatePath("/whatsapp/simular");
    return;
  }
  const cfg = await lerConfigWhatsapp();
  try {
    const { texto: resposta, efeitos } = await responder(c, await lerHistorico(c.id), cfg);
    for (const balao of dividirResposta(resposta || "")) {
      await consultar(
        `insert into whatsapp_mensagens (contato_id, direcao, autor, tipo, texto, status, respondida) values ($1, 'saida', 'robo', 'text', $2, 'simulado', true)`,
        [c.id, balao],
      );
    }
    for (const img of efeitos.imagens) {
      await consultar(
        `insert into whatsapp_mensagens (contato_id, direcao, autor, tipo, texto, status, respondida) values ($1, 'saida', 'robo', 'image', $2, 'simulado', true)`,
        [c.id, `🖼️ ${img.legenda} (${img.link})`],
      );
    }
    if (efeitos.chamouEquipe) {
      await consultar(
        `insert into whatsapp_mensagens (contato_id, direcao, autor, tipo, texto, status, respondida) values ($1, 'saida', 'equipe', 'nota', $2, 'simulado', true)`,
        [c.id, `🙋 O robô chamou a equipe: ${efeitos.chamouEquipe}`],
      );
    }
  } catch (e) {
    await consultar(
      `insert into whatsapp_mensagens (contato_id, direcao, autor, tipo, texto, status, erro, respondida) values ($1, 'saida', 'robo', 'text', null, 'failed', $2, true)`,
      [c.id, (e as Error).message.slice(0, 500)],
    );
  }
  revalidatePath("/whatsapp/simular");
}

/** Apaga a conversa de teste (e as degustações que ela pediu) para começar outro cliente. */
export async function recomecarSimulacao() {
  await exigirDono();
  const c = await consultarUm<{ id: string }>(`select id from whatsapp_contatos where whatsapp = $1`, [NUMERO_SIMULACAO]);
  if (c) {
    await consultar(`delete from degustacoes where contato_id = $1`, [c.id]);
    await consultar(`delete from whatsapp_contatos where id = $1`, [c.id]);
  }
  revalidatePath("/whatsapp/simular");
}
