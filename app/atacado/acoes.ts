"use server";

import { createHash } from "node:crypto";
import { headers } from "next/headers";
import { after } from "next/server";
import { z } from "zod";
import { consultar, consultarUm } from "@/lib/db";
import { lerConfig } from "@/lib/dados";
import { configAtacado } from "@/lib/leads-config";
import { enviarEventosMeta } from "@/lib/meta-capi";
import { avisarEquipe } from "@/lib/push";
import { chamarLeadsSemMensagem, ESPERA_BOAS_VINDAS_MIN } from "@/lib/whatsapp/boas-vindas";
import { canalDaOrigem, fbcDoFbclid, lerOrigem } from "@/lib/regras/lead";
import {
  faltandoAtacado,
  limparRespostasAtacado,
  mensagemWhatsappAtacado,
  PERGUNTAS_ATACADO,
  qualificarAtacado,
  type RespostasAtacado,
  type RotaAtacado,
  type TemperaturaAtacado,
} from "@/lib/regras/lead-atacado";
import { normalizarWhatsapp } from "@/lib/regras/telefone";

export type ResultadoLeadAtacado =
  | { ok: true; temperatura: TemperaturaAtacado; rota: RotaAtacado; mensagem: string; qualificado: boolean; whatsapp: string }
  | { ok: false; erro: string };

const Entrada = z.object({
  nome: z.string().trim().min(2, "Diga como podemos te chamar.").max(80),
  whatsapp: z.string().trim().min(8, "Informe seu WhatsApp com DDD.").max(30),
  instagram: z.string().trim().max(120).optional().default(""),
  cidade: z.string().trim().max(80).optional().default(""),
  respostas: z.record(z.string(), z.union([z.string().max(40), z.array(z.string().max(40)).max(10)])),
  busca: z.string().max(2000).optional().default(""),
  pagina: z.string().max(500).optional().default(""),
  referencia: z.string().max(500).optional().default(""),
  eventoId: z.string().regex(/^[\w-]{8,64}$/),
  inicio: z.number().int().nonnegative(),
  armadilha: z.string().optional().default(""),
  fbp: z.string().max(200).optional().default(""),
  fbc: z.string().max(400).optional().default(""),
});

export type EntradaLeadAtacado = z.input<typeof Entrada>;

const MAX_POR_HORA = 5;

const capiStartop = () => ({ pixel: configAtacado.pixelId, token: process.env.STARTOP_META_CAPI_TOKEN?.trim() || null });

export async function enviarLeadAtacado(entrada: EntradaLeadAtacado): Promise<ResultadoLeadAtacado> {
  const v = Entrada.safeParse(entrada);
  if (!v.success) return { ok: false, erro: v.error.issues[0]?.message ?? "Confira os dados e tente de novo." };
  const d = v.data;

  const respostas: RespostasAtacado = limparRespostasAtacado(d.respostas as RespostasAtacado);
  if (faltandoAtacado(respostas).length > 0) return { ok: false, erro: "Faltou responder alguma pergunta. Volte e confira." };
  const whatsapp = normalizarWhatsapp(d.whatsapp);
  if (!whatsapp) return { ok: false, erro: "WhatsApp inválido. Use DDD + número, ex.: (21) 99999-8888." };
  const instagram = d.instagram.replace(/^https?:\/\/(www\.)?instagram\.com\//i, "@").replace(/\/+$/, "");

  const q = qualificarAtacado(respostas);
  const mensagem = mensagemWhatsappAtacado({ nome: d.nome, loja: instagram, cidade: d.cidade, respostas });
  // WhatsApp de vendas das Configurações (o mesmo do /pedir): troca sem novo deploy
  const zapVendas = (await lerConfig().then((c) => c.fabrica_whatsapp).catch(() => null))?.replace(/\D/g, "") || configAtacado.whatsapp;
  const resposta: ResultadoLeadAtacado = { ok: true, temperatura: q.temperatura, rota: q.rota, mensagem, qualificado: q.temperatura === "quente", whatsapp: zapVendas };

  // robô: preencheu o campo escondido ou respondeu tudo em menos de 4 segundos. Finge que deu certo e não grava.
  const segundos = Math.round((Date.now() - d.inicio) / 1000);
  if (d.armadilha || segundos < 4) return { ...resposta, temperatura: "frio", rota: "catalogo", qualificado: false };

  const h = await headers();
  const ip = h.get("x-forwarded-for")?.split(",")[0]?.trim() || h.get("x-real-ip") || null;
  const userAgent = h.get("user-agent")?.slice(0, 400) ?? null;
  const ipHash = ip ? createHash("sha256").update(`${process.env.LEADS_SAL ?? "apice"}:${ip}`).digest("hex") : null;

  if (ipHash) {
    const recentes = await consultarUm<{ n: number }>(
      `select count(*)::int as n from leads_atacado where ip_hash = $1 and criado_em > now() - interval '1 hour'`,
      [ipHash],
    );
    if ((recentes?.n ?? 0) >= MAX_POR_HORA) return { ok: false, erro: "Recebemos vários envios daqui. Tente de novo mais tarde." };
  }

  const origem = lerOrigem(d.busca);
  try {
    await consultar(
      `insert into leads_atacado (nome, whatsapp, instagram, cidade, respostas, pontuacao, temperatura, rota, motivo, canal,
                                  utm_source, utm_medium, utm_campaign, utm_content, utm_term, fbclid, ref,
                                  pagina, referencia, evento_id, ip_hash, user_agent, segundos_para_responder)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23)
       on conflict (evento_id) do nothing`,
      [
        d.nome,
        whatsapp,
        instagram || null,
        d.cidade || null,
        JSON.stringify(respostas),
        q.pontuacao,
        q.temperatura,
        q.rota,
        q.motivo,
        canalDaOrigem(origem),
        origem.utm_source ?? null,
        origem.utm_medium ?? null,
        origem.utm_campaign ?? null,
        origem.utm_content ?? null,
        origem.utm_term ?? null,
        origem.fbclid ?? null,
        origem.ref ?? null,
        d.pagina || null,
        d.referencia || null,
        d.eventoId,
        ipHash,
        userAgent,
        segundos,
      ],
    );
  } catch (e) {
    console.error(e);
    return { ok: false, erro: "Não deu para enviar agora. Tente de novo em instantes." };
  }

  await consultar(`update leads_atacado_funil set concluiu = true where evento_id = $1`, [d.eventoId]).catch(() => {});

  // avisa no celular do dono na hora: o lead esfria rápido, e o morno foi prometido "em até 1 dia útil"
  const emoji = { quente: "🔥", morno: "🌤️", frio: "❄️" }[q.temperatura];
  after(() =>
    avisarEquipe(
      `${emoji} Lead ${q.temperatura} do atacado: ${d.nome}`,
      [d.cidade, instagram, `nota ${q.pontuacao}`, canalDaOrigem(origem) === "anuncio" ? "veio do anúncio" : null].filter(Boolean).join(" · "),
      "/leads-atacado",
      `lead-${d.eventoId}`,
    ),
  );

  // se a pessoa não escrever no WhatsApp (no Instagram às vezes o envio não sai), o robô chama primeiro
  after(async () => {
    await new Promise((ok) => setTimeout(ok, ESPERA_BOAS_VINDAS_MIN * 60_000 + 15_000));
    await chamarLeadsSemMensagem().catch((e) => console.error("boas-vindas formulario", e));
  });

  const capi = capiStartop();
  if (capi.pixel && capi.token) {
    const base = {
      url: d.pagina || null,
      ip,
      userAgent,
      fbp: d.fbp || null,
      fbc: d.fbc || fbcDoFbclid(origem.fbclid) || null,
      telefone: whatsapp,
      primeiroNome: d.nome.split(/\s+/)[0],
      cidade: d.cidade || null,
    };
    const dados = { temperatura: q.temperatura, pontuacao: q.pontuacao, canal: canalDaOrigem(origem) };
    after(() =>
      enviarEventosMeta(
        [
          { ...base, nome: "Lead", id: d.eventoId, dados },
          ...(q.temperatura === "quente" ? [{ ...base, nome: "LeadQualificado", id: `${d.eventoId}-q`, dados }] : []),
        ],
        capi,
      ),
    );
  }

  return resposta;
}

/** Marca que o lead foi para o WhatsApp na tela final. */
export async function registrarCliqueWhatsappAtacado(eventoId: string): Promise<void> {
  if (!/^[\w-]{8,64}$/.test(eventoId)) return;
  try {
    await consultar(`update leads_atacado set clicou_whatsapp_em = now() where evento_id = $1 and clicou_whatsapp_em is null`, [eventoId]);
  } catch (e) {
    console.error(e);
  }
}

const ETAPAS_FUNIL = new Set(["nome", "contato", ...PERGUNTAS_ATACADO.map((p) => p.id)]);

/** Guarda até onde a visita chegou no formulário (sem dado pessoal), para o painel mostrar onde as pessoas desistem. */
export async function registrarEtapaAtacado(eventoId: string, etapa: string, ordem: number, busca: string): Promise<void> {
  if (!/^[\w-]{8,64}$/.test(eventoId) || !ETAPAS_FUNIL.has(etapa) || !Number.isInteger(ordem) || ordem < 0 || ordem > 50) return;
  try {
    await consultar(
      `insert into leads_atacado_funil (evento_id, etapa, ordem, canal) values ($1, $2, $3, $4)
       on conflict (evento_id) do update
         set etapa = case when excluded.ordem >= leads_atacado_funil.ordem then excluded.etapa else leads_atacado_funil.etapa end,
             ordem = greatest(leads_atacado_funil.ordem, excluded.ordem)
       where not leads_atacado_funil.concluiu`,
      [eventoId, etapa, ordem, canalDaOrigem(lerOrigem(String(busca).slice(0, 2000)))],
    );
  } catch (e) {
    console.error(e);
  }
}
