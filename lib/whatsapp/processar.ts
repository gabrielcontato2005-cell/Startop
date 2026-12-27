import "server-only";
import { consultar, consultarUm } from "@/lib/db";
import { avisarEquipe } from "@/lib/push";
import { dividirResposta, lerWebhook, pediuParaParar, type EntradaWhatsapp } from "@/lib/regras/whatsapp";
import { formatarWhatsapp, normalizarWhatsapp } from "@/lib/regras/telefone";
import { baixarMidia, enviarImagem, enviarTexto, marcarLidaDigitando, whatsappConfigurado } from "./api";
import { respostaPronta } from "./resposta-pronta";
import { transcreverAudio, transcricaoConfigurada } from "./transcrever";
import { avisarSemSaldo, iaConfigurada, ligarLeadDoFormulario, responder, semSaldoIa, type ConfigRobo, type Contato, type ImagemTurno, type MensagemHistorico } from "./vendedor";

export type ConfigWhatsapp = ConfigRobo & {
  robo_ligado: boolean;
  followup_ligado: boolean;
  phone_number_id: string | null;
  ia_saldo_usd: number;
  ia_gasto_usd: number;
  followup_max: number;
  followup_modelos: string;
  modelo_formulario: string;
  modelo_idioma: string;
};

export async function lerConfigWhatsapp(): Promise<ConfigWhatsapp> {
  const c = await consultarUm<ConfigWhatsapp>(
    `select robo_ligado, followup_ligado, followup_max, followup_modelos, modelo_formulario, modelo_idioma, pausa_equipe_horas, modelo_ia, instrucoes,
            degustacao_ligada, degustacao_regras, emergencial_ligada, emergencial_faixas,
            phone_number_id, ia_saldo_usd::float8, ia_gasto_usd::float8
       from whatsapp_config where id`,
  );
  return c!;
}

const numeroDe = (waId: string) => normalizarWhatsapp(waId) ?? waId.replace(/\D/g, "");

const dormir = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Grava uma mensagem que chegou. Devolve o contato, ou null se a Meta mandou a mesma mensagem de novo. */
async function gravarEntrada(e: EntradaWhatsapp): Promise<{ contatoId: string; novo: boolean } | null> {
  const numero = numeroDe(e.de);
  // a Meta reenvia o webhook se demorarmos: a mesma mensagem não conta duas vezes
  if (await consultarUm(`select 1 from whatsapp_mensagens where wa_id = $1`, [e.wa_id])) return null;
  const contato = await consultarUm<{ id: string; novo: boolean }>(
    `insert into whatsapp_contatos (whatsapp, wa_id, nome_perfil, origem, anuncio, ultima_entrada_em, etapa, nao_lidas)
     values ($1, $2, $3, case when $4::jsonb is null then 'whatsapp' else 'anuncio' end, $4::jsonb, $5, 'conversando', 1)
     on conflict (whatsapp) do update set
       wa_id = excluded.wa_id,
       nome_perfil = coalesce(excluded.nome_perfil, whatsapp_contatos.nome_perfil),
       anuncio = coalesce(whatsapp_contatos.anuncio, excluded.anuncio),
       ultima_entrada_em = greatest(whatsapp_contatos.ultima_entrada_em, excluded.ultima_entrada_em),
       nao_lidas = whatsapp_contatos.nao_lidas + 1,
       -- respondeu: a contagem de follow-ups recomeça
       followups_enviados = 0,
       etapa = case when whatsapp_contatos.etapa = 'novo' then 'conversando' else whatsapp_contatos.etapa end
     returning id, (xmax = 0) as novo`,
    [numero, e.de, e.nome_perfil, e.anuncio ? JSON.stringify(e.anuncio) : null, e.quando.toISOString()],
  );
  if (!contato) return null;
  const msg = await consultarUm<{ id: string }>(
    `insert into whatsapp_mensagens (contato_id, direcao, autor, tipo, texto, wa_id, midia_id, criado_em)
     values ($1, 'entrada', 'cliente', $2, $3, $4, $5, $6) on conflict (wa_id) do nothing returning id`,
    [contato.id, e.tipo, e.texto || null, e.wa_id, e.midia_id, e.quando.toISOString()],
  );
  if (!msg) return null;
  if (contato.novo) {
    await ligarLeadDoFormulario(contato.id, numero);
    await consultar(
      `update whatsapp_contatos w set cliente_id = c.id, loja = coalesce(w.loja, c.nome_loja) from clientes c where w.id = $1 and c.whatsapp = $2`,
      [contato.id, numero],
    );
  }
  return { contatoId: contato.id, novo: contato.novo };
}

/** Lê o webhook da Meta, grava tudo e devolve os contatos que precisam de resposta. */
export async function receberWebhook(corpo: unknown): Promise<string[]> {
  const { entradas, status, ecos } = lerWebhook(corpo);
  const contatos = new Set<string>();
  const cfg = await lerConfigWhatsapp();

  for (const e of entradas) {
    const g = await gravarEntrada(e);
    if (!g) continue;
    if (e.texto && pediuParaParar(e.texto)) {
      await consultar(`update whatsapp_contatos set etapa = 'nao_incomodar' where id = $1`, [g.contatoId]);
      if (whatsappConfigurado() && cfg.robo_ligado) {
        await enviarESalvar(g.contatoId, e.de, "Tudo certo, não vamos mais te mandar mensagens. Se precisar de algo, é só chamar aqui 🙏", "robo").catch((x) =>
          console.error("whatsapp parar", x),
        );
      }
      await consultar(`update whatsapp_mensagens set respondida = true where contato_id = $1 and direcao = 'entrada'`, [g.contatoId]);
      continue;
    }
    contatos.add(g.contatoId);
  }

  for (const s of status) {
    const m = await consultarUm<{ contato_id: string; nome: string | null; whatsapp: string }>(
      `update whatsapp_mensagens set status = $2, erro = coalesce($3, erro) from whatsapp_contatos w
        where whatsapp_mensagens.wa_id = $1 and w.id = whatsapp_mensagens.contato_id and whatsapp_mensagens.status is distinct from 'failed'
        returning whatsapp_mensagens.contato_id, coalesce(w.nome, w.nome_perfil) as nome, w.whatsapp`,
      [s.wa_id, s.status, s.erro],
    );
    // a Meta aceitou mas não entregou: o cliente ficou sem a resposta, a equipe precisa saber na hora
    if (m && s.status === "failed" && /\b131049\b/.test(s.erro ?? "")) {
      // limite da Meta de propaganda por pessoa: insistir na hora não adianta. O follow-up diário tenta de novo
      // só depois de 20 h sem conversa, na rodada das 10h seguinte (1 a 2 dias depois).
      await avisarEquipe(
        `⏸️ Meta segurou a mensagem`,
        `${m.nome || formatarWhatsapp(m.whatsapp)}: limite de propaganda por pessoa da Meta. O robô tenta de novo em 1 a 2 dias; se quiser, chame pelo celular.`,
        `/whatsapp/${m.contato_id}`,
      );
    } else if (m && s.status === "failed") {
      await avisarEquipe(`⚠️ Mensagem não entregue`, `${m.nome || formatarWhatsapp(m.whatsapp)}: ${s.erro || "a Meta recusou"}. Responda pelo sistema.`, `/whatsapp/${m.contato_id}`);
    }
  }

  // a equipe respondeu pelo app do celular (coexistência): grava e o robô sai da conversa por um tempo
  for (const e of ecos) {
    const c = await consultarUm<{ id: string }>(
      `update whatsapp_contatos set ultima_saida_em = $2, robo_pausado_ate = $2::timestamptz + make_interval(hours => $3), nao_lidas = 0
        where whatsapp = $1 returning id`,
      [numeroDe(e.para), e.quando.toISOString(), cfg.pausa_equipe_horas],
    );
    if (!c) continue;
    await consultar(
      `insert into whatsapp_mensagens (contato_id, direcao, autor, tipo, texto, wa_id, criado_em) values ($1, 'saida', 'equipe', $2, $3, $4, $5)
       on conflict (wa_id) do nothing`,
      [c.id, e.tipo, e.texto || null, e.wa_id, e.quando.toISOString()],
    );
    await consultar(`update whatsapp_mensagens set respondida = true where contato_id = $1 and direcao = 'entrada'`, [c.id]);
  }
  return [...contatos];
}

/** Manda um texto (em balões) e grava cada balão como saída. */
export async function enviarESalvar(contatoId: string, para: string, texto: string, autor: "robo" | "equipe" | "followup") {
  for (const balao of dividirResposta(texto)) {
    let waId: string | null = null;
    let erro: string | null = null;
    try {
      waId = await enviarTexto(para, balao);
    } catch (e) {
      erro = (e as Error).message;
    }
    await consultar(
      `insert into whatsapp_mensagens (contato_id, direcao, autor, tipo, texto, wa_id, status, erro, respondida) values ($1, 'saida', $2, 'text', $3, $4, $5, $6, true)`,
      [contatoId, autor, balao, waId, waId ? "sent" : "failed", erro],
    );
    if (erro) throw new Error(erro);
    await consultar(`update whatsapp_contatos set ultima_saida_em = now() where id = $1`, [contatoId]);
    // pausa curtinha entre balões, como alguém digitando
    if (dividirResposta(texto).length > 1) await dormir(900);
  }
}

/**
 * Mensagem escrita pela equipe na tela. A linha é gravada antes de enviar, com o id que veio do navegador:
 * se o mesmo envio chegar duas vezes, só o primeiro sai. Devolve o erro da Meta, ou null se foi.
 */
export async function enviarDaEquipe(id: string, contatoId: string, para: string, texto: string): Promise<string | null> {
  const [nova] = await consultar(
    `insert into whatsapp_mensagens (id, contato_id, direcao, autor, tipo, texto, status, respondida) values ($1, $2, 'saida', 'equipe', 'text', $3, 'enviando', true)
     on conflict (id) do nothing returning id`,
    [id, contatoId, texto],
  );
  if (!nova) return (await consultarUm<{ erro: string | null }>(`select erro from whatsapp_mensagens where id = $1`, [id]))?.erro ?? null;
  try {
    const waId = await enviarTexto(para, texto);
    await consultar(`update whatsapp_mensagens set wa_id = $2, status = 'sent' where id = $1`, [id, waId]);
    await consultar(`update whatsapp_contatos set ultima_saida_em = now() where id = $1`, [contatoId]);
    return null;
  } catch (e) {
    const erro = (e as Error).message;
    await consultar(`update whatsapp_mensagens set status = 'failed', erro = $2 where id = $1`, [id, erro]);
    return erro;
  }
}

/**
 * Resumo do estado da conversa (última mensagem, entregues, lidas, robô). Muda quando há algo novo para mostrar:
 * a tela só recarrega quando ele muda.
 */
export async function assinaturaDaConversa(contatoId: string): Promise<string> {
  const r = await consultarUm<{ a: string }>(
    `select concat_ws('|', w.etapa, w.robo_ativo, coalesce(w.robo_pausado_ate > now(), false), w.reclamacao_aberta, md5(coalesce(w.observacoes, '')),
              m.n, m.ultima, m.entregues, m.lidas, m.falhas, m.indo) as a
       from whatsapp_contatos w,
            lateral (select count(*) n, max(criado_em) ultima, count(*) filter (where status = 'delivered') entregues, count(*) filter (where status = 'read') lidas,
                            count(*) filter (where status = 'failed') falhas, count(*) filter (where status = 'enviando') indo
                       from whatsapp_mensagens where contato_id = w.id) m
      where w.id = $1`,
    [contatoId],
  );
  return r?.a ?? "";
}

/** Manda uma imagem (tabela de preços) e grava como saída do robô. */
async function enviarImagemESalvar(contatoId: string, para: string, link: string, legenda: string) {
  let waId: string | null = null;
  let erro: string | null = null;
  try {
    waId = await enviarImagem(para, link, legenda);
  } catch (e) {
    erro = (e as Error).message;
  }
  await consultar(
    `insert into whatsapp_mensagens (contato_id, direcao, autor, tipo, texto, wa_id, status, erro, respondida) values ($1, 'saida', 'robo', 'image', $2, $3, $4, $5, true)`,
    [contatoId, `🖼️ ${legenda}`, waId, waId ? "sent" : "failed", erro],
  );
  if (!erro) await consultar(`update whatsapp_contatos set ultima_saida_em = now() where id = $1`, [contatoId]);
}

type Pendente = { id: string; tipo: string; texto: string | null; midia_id: string | null; wa_id: string; criado_em: string };

async function prepararPendentes(pendentes: Pendente[]): Promise<ImagemTurno[]> {
  const imagens: ImagemTurno[] = [];
  for (const p of pendentes) {
    if (p.tipo === "audio" && !p.texto && p.midia_id) {
      let t = "[áudio que não deu para ouvir: peça para repetir ou escrever]";
      if (transcricaoConfigurada()) {
        try {
          const { dados, mime } = await baixarMidia(p.midia_id);
          const transcrito = await transcreverAudio(dados, mime);
          if (transcrito) t = `[áudio] ${transcrito}`;
        } catch (e) {
          console.error("whatsapp áudio", e);
        }
      }
      p.texto = t;
      await consultar(`update whatsapp_mensagens set texto = $2 where id = $1`, [p.id, t]);
    }
    if (p.tipo === "image" && p.midia_id && imagens.length < 3) {
      try {
        const { dados, mime } = await baixarMidia(p.midia_id);
        const tipo = mime.split(";")[0];
        if (dados.length < 4_500_000 && ["image/jpeg", "image/png", "image/webp", "image/gif"].includes(tipo)) {
          imagens.push({ base64: dados.toString("base64"), mime: tipo as ImagemTurno["mime"] });
        }
      } catch (e) {
        console.error("whatsapp foto", e);
      }
    }
  }
  return imagens;
}

export async function lerHistorico(contatoId: string, limite = 40): Promise<(MensagemHistorico & { id: string })[]> {
  const h = await consultar<MensagemHistorico & { id: string }>(
    `select * from (select id, direcao, autor, texto, tipo, criado_em, (direcao = 'entrada' and not respondida) as pendente from whatsapp_mensagens where contato_id = $1 and (erro is null or wa_id is not null)
       order by criado_em desc limit $2) x order by criado_em`,
    [contatoId, limite],
  );
  return h;
}

const LEAD_STATUS: Record<string, string> = { negociando: "em_contato", interessado: "em_contato", fechou: "fechado", perdido: "perdido" };

/** Tempo máximo de uma resposta: depois disso a trava da conversa vence. Igual ao maxDuration do webhook (300 s). */
const TRAVA = "interval '5 minutes'";
const ESPERA_MS = 5000;
const ESPERAS = 36;

type ContatoTravado = Contato & { wa_id: string | null };

/** Pega a conversa para este processo responder. Null se o robô está desligado, pausado ou já respondendo nela. */
function travarConversa(contatoId: string) {
  return consultarUm<ContatoTravado>(
    `update whatsapp_contatos set processando_desde = now()
      where id = $1 and (processando_desde is null or processando_desde < now() - ${TRAVA})
        and robo_ativo and (robo_pausado_ate is null or robo_pausado_ate < now())
      returning id, whatsapp, wa_id, nome, nome_perfil, loja, cidade, etapa, origem, observacoes, followups_enviados, lead_atacado_id`,
    [contatoId],
  );
}

/**
 * Se outro processo já está respondendo esta conversa, espera ele terminar: normalmente ele responde esta mensagem
 * também; se não responder, este assume. "respondida" = não sobrou nada para fazer.
 */
async function esperarVez(contatoId: string): Promise<ContatoTravado | "respondida" | null> {
  for (let i = 0; ; i++) {
    const c = await travarConversa(contatoId);
    if (c) return c;
    const s = await consultarUm<{ ocupada: boolean; pendente: boolean }>(
      `select (w.robo_ativo and (w.robo_pausado_ate is null or w.robo_pausado_ate < now())) as ocupada,
              exists (select 1 from whatsapp_mensagens m where m.contato_id = w.id and m.direcao = 'entrada' and not m.respondida) as pendente
         from whatsapp_contatos w where w.id = $1`,
      [contatoId],
    );
    if (!s?.pendente) return "respondida";
    if (!s.ocupada || i >= ESPERAS) return null;
    await dormir(ESPERA_MS);
  }
}

/**
 * Responde as mensagens novas de um contato. Espera uns segundos porque o cliente costuma mandar várias
 * mensagens seguidas: quem chegar por último responde tudo de uma vez.
 * Devolve true quando a IA respondeu (tem saldo).
 */
export async function processarContato(contatoId: string): Promise<boolean> {
  // cada resposta da IA custa crédito: espera o cliente terminar de escrever e responde tudo de uma vez
  await dormir(10000);
  const maisNova = await consultarUm<{ ha_ms: number }>(
    `select extract(epoch from (now() - max(criado_em))) * 1000 as ha_ms from whatsapp_mensagens where contato_id = $1 and direcao = 'entrada' and not respondida`,
    [contatoId],
  );
  if (maisNova?.ha_ms == null) return false;
  // chegou outra mensagem há pouco: a chamada dela responde tudo
  if (maisNova.ha_ms < 9000) return false;

  const cfg = await lerConfigWhatsapp();
  const podeResponder = cfg.robo_ligado && whatsappConfigurado() && iaConfigurada();

  const c = podeResponder ? await esperarVez(contatoId) : null;
  if (c === "respondida") return false;

  if (!c) {
    // robô desligado ou pausado nessa conversa: só avisa a equipe
    const info = await consultarUm<{ nome: string | null; whatsapp: string; texto: string | null }>(
      `select coalesce(w.nome, w.nome_perfil) as nome, w.whatsapp,
              (select texto from whatsapp_mensagens m where m.contato_id = w.id and m.direcao = 'entrada' order by criado_em desc limit 1) as texto
         from whatsapp_contatos w where w.id = $1`,
      [contatoId],
    );
    if (info) await avisarEquipe(`💬 ${info.nome || formatarWhatsapp(info.whatsapp)}`, info.texto || "Mensagem nova no WhatsApp", `/whatsapp/${contatoId}`, `whatsapp-${contatoId}`);
    return false;
  }

  let iaRespondeu = false;
  try {
    for (let rodada = 0; rodada < 3; rodada++) {
      const pendentes = await consultar<Pendente>(
        `select id, tipo, texto, midia_id, wa_id, criado_em from whatsapp_mensagens where contato_id = $1 and direcao = 'entrada' and not respondida order by criado_em`,
        [c.id],
      );
      if (!pendentes.length) break;
      await marcarLidaDigitando(pendentes.at(-1)!.wa_id);
      const pronta = await respostaPronta(c, pendentes);
      if (pronta) {
        await consultar(`update whatsapp_mensagens set respondida = true where id = any($1::uuid[])`, [pendentes.map((p) => p.id)]);
        if (pronta.texto) await enviarESalvar(c.id, c.wa_id || c.whatsapp, pronta.texto, "robo");
        await consultar(`update whatsapp_contatos set nao_lidas = 0 where id = $1`, [c.id]);
        continue;
      }
      const imagens = await prepararPendentes(pendentes);
      // o que chegou depois de ler os pendentes fica para a próxima rodada, senão seria respondido duas vezes
      const ids = new Set(pendentes.map((p) => p.id));
      const historico = (await lerHistorico(c.id)).filter((m) => !m.pendente || ids.has(m.id));
      const { texto, efeitos } = await responder(c, historico, cfg, {
        imagens,
        tarefa:
          Date.now() - new Date(pendentes[0].criado_em).getTime() > 3600_000
            ? "O cliente está esperando resposta há mais de 1 hora. Comece com um pedido de desculpas bem curto pela demora e responda o que ele escreveu."
            : undefined,
      });
      iaRespondeu = true;
      // a equipe entrou na conversa enquanto a IA pensava: vale o que a pessoa escreveu, a resposta do robô é descartada
      const daEquipe = await consultarUm(
        `select 1 from whatsapp_mensagens where contato_id = $1 and direcao = 'saida' and autor = 'equipe'
           and criado_em > now() - interval '10 minutes' and not (id = any($2::uuid[]))`,
        [c.id, historico.map((m) => m.id)],
      );
      if (daEquipe) break;
      // marca antes de mandar: se a Meta falhar, o erro fica na mensagem e não repete a resposta em loop
      await consultar(`update whatsapp_mensagens set respondida = true where id = any($1::uuid[])`, [[...ids]]);
      if (!texto && !efeitos.imagens.length && !efeitos.chamouEquipe) {
        await avisarEquipe(`⚠️ Robô ficou sem resposta`, `${c.nome || c.nome_perfil || formatarWhatsapp(c.whatsapp)}: responda pelo sistema.`, `/whatsapp/${c.id}`);
      }
      if (texto) await enviarESalvar(c.id, c.wa_id || c.whatsapp, texto, "robo");
      for (const img of efeitos.imagens) await enviarImagemESalvar(c.id, c.wa_id || c.whatsapp, img.link, img.legenda);
      await consultar(`update whatsapp_contatos set nao_lidas = 0 where id = $1`, [c.id]);

      if (efeitos.etapa) {
        const status = LEAD_STATUS[efeitos.etapa];
        if (status && c.lead_atacado_id) {
          await consultar(
            `update leads_atacado set status = $2 where id = $1 and (status = 'novo' or $2 in ('fechado', 'perdido'))`,
            [c.lead_atacado_id, status],
          );
        }
        if (efeitos.etapa === "fechou") {
          await avisarEquipe(`🎉 Venda pelo WhatsApp: ${c.nome || c.nome_perfil || formatarWhatsapp(c.whatsapp)}`, "O vendedor mandou o link e o cliente vai pedir.", `/whatsapp/${c.id}`);
        }
      }
      if (efeitos.pausou) break;
    }
  } catch (e) {
    console.error("whatsapp vendedor", e);
    if (semSaldoIa(e)) await avisarSemSaldo();
    else await avisarEquipe(`⚠️ Robô do WhatsApp falhou`, `${c.nome || formatarWhatsapp(c.whatsapp)}: responda pelo sistema.`, `/whatsapp/${c.id}`);
  } finally {
    await consultar(`update whatsapp_contatos set processando_desde = null where id = $1`, [c.id]);
  }
  return iaRespondeu;
}

/** Conversas das últimas 23 h em que o cliente escreveu e ficou sem resposta (ex.: o saldo da IA acabou). */
const ESPERANDO = `from whatsapp_contatos w
  where w.robo_ativo and (w.robo_pausado_ate is null or w.robo_pausado_ate < now()) and w.etapa <> 'nao_incomodar'
    and w.whatsapp <> '5500000000000'
    and exists (select 1 from whatsapp_mensagens m where m.contato_id = w.id and m.direcao = 'entrada' and not m.respondida
                 and m.criado_em between now() - interval '23 hours' and now() - interval '3 minutes')`;

export async function contarEsperando(): Promise<number> {
  return (await consultarUm<{ n: number }>(`select count(*)::int as n ${ESPERANDO}`))?.n ?? 0;
}

/** Responde quem ficou esperando, os mais antigos primeiro. Devolve quantas conversas ele tentou. */
export async function responderEsperando(limite = 30): Promise<number> {
  const cfg = await lerConfigWhatsapp();
  if (!cfg.robo_ligado || !whatsappConfigurado() || !iaConfigurada()) return 0;
  const fila = await consultar<{ id: string }>(`select w.id ${ESPERANDO} order by w.ultima_entrada_em limit $1`, [limite]);
  for (let i = 0; i < fila.length; i += 5) {
    await Promise.all(fila.slice(i, i + 5).map((c) => processarContato(c.id).catch((e) => console.error("whatsapp esperando", e))));
  }
  return fila.length;
}
