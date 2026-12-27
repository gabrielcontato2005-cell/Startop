import { randomUUID } from "node:crypto";
import type pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { URL, conectar } from "./ajuda";

const falso = vi.hoisted(() => ({ enviados: [] as string[], falha: "" }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/push", () => ({ avisarEquipe: async () => {} }));
vi.mock("@/lib/sessao", () => ({ exigirEquipe: async () => ({}), exigirDono: async () => ({}) }));
vi.mock("@/lib/whatsapp/api", () => ({
  whatsappConfigurado: () => true,
  enviarTexto: async (_: string, t: string) => {
    await new Promise((r) => setTimeout(r, 30));
    if (falso.falha) throw new Error(falso.falha);
    falso.enviados.push(t);
    return `e-${Math.random()}`;
  },
}));

const ZAP = "5521900000055";

describe.skipIf(!URL)("mensagem da equipe pela tela", () => {
  let c: pg.Client;
  let contato: string;
  let responder: typeof import("@/app/(app)/whatsapp/acoes").responderManual;
  beforeAll(async () => {
    process.env.DATABASE_URL = URL;
    c = await conectar();
    ({ responderManual: responder } = await import("@/app/(app)/whatsapp/acoes"));
  });
  const limpar = () => c.query(`delete from whatsapp_contatos where whatsapp = $1`, [ZAP]);
  afterAll(async () => {
    await limpar();
    await c.end();
  });
  beforeEach(async () => {
    falso.enviados.length = 0;
    falso.falha = "";
    await limpar();
    contato = (await c.query(`insert into whatsapp_contatos (whatsapp, nao_lidas) values ($1, 2) returning id`, [ZAP])).rows[0].id;
    await c.query(`insert into whatsapp_mensagens (contato_id, direcao, autor, texto) values ($1, 'entrada', 'cliente', 'oi')`, [contato]);
  });
  const saidas = async () => (await c.query(`select id, texto, status, erro from whatsapp_mensagens where contato_id = $1 and direcao = 'saida'`, [contato])).rows;

  it("o mesmo envio duas vezes sai uma vez só; texto igual em outro envio sai", async () => {
    const id = randomUUID();
    const r = await Promise.all([responder(contato, id, "bom dia"), responder(contato, id, "bom dia")]);
    expect(r).toEqual([{ erro: null }, { erro: null }]);
    expect(falso.enviados).toEqual(["bom dia"]);
    expect(await saidas()).toMatchObject([{ id, status: "sent" }]);
    await responder(contato, randomUUID(), "bom dia");
    expect(falso.enviados).toHaveLength(2);
    const w = (await c.query(`select nao_lidas, robo_pausado_ate > now() as pausado, (select bool_and(respondida) from whatsapp_mensagens where contato_id = w.id) as respondida from whatsapp_contatos w where id = $1`, [contato])).rows[0];
    expect(w).toEqual({ nao_lidas: 0, pausado: true, respondida: true });
  });

  it("falha da Meta aparece na conversa e a assinatura muda", async () => {
    const { assinaturaDaConversa } = await import("@/lib/whatsapp/processar");
    const antes = await assinaturaDaConversa(contato);
    expect(await assinaturaDaConversa(contato)).toBe(antes);
    falso.falha = "(131047) Re-engagement message";
    expect(await responder(contato, randomUUID(), "oi")).toEqual({ erro: "janela" });
    expect(await saidas()).toMatchObject([{ status: "failed", erro: falso.falha }]);
    expect(await assinaturaDaConversa(contato)).not.toBe(antes);
  });
});
