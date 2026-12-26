import type pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { URL, conectar, zerar } from "./ajuda";

const falso = vi.hoisted(() => ({
  status: "APPROVED",
  criar: vi.fn(async () => "PENDING"),
  enviados: [] as { modelo: string; variaveis: string[] }[],
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/push", () => ({ avisarEquipe: async () => {} }));
vi.mock("@/lib/whatsapp/api", () => ({
  MODELO_NAO_EXISTE: "não existe na Meta",
  whatsappConfigurado: () => true,
  statusDoModelo: async () => falso.status,
  criarModelo: falso.criar,
  enviarModelo: async (_: string, modelo: string, __: string, variaveis: string[]) => {
    falso.enviados.push({ modelo, variaveis });
    return `modelo-${Math.random()}`;
  },
}));

describe.skipIf(!URL)("follow-up de quem sumiu", () => {
  let c: pg.Client;
  let rodar: () => Promise<{ encerramentos: number; modelos: number }>;
  let contato: string;

  const passarDias = (n: number) =>
    c.query(
      `with m as (update whatsapp_mensagens set criado_em = criado_em - make_interval(days => $2) where contato_id = $1)
       update whatsapp_contatos set ultima_entrada_em = ultima_entrada_em - make_interval(days => $2),
              ultima_saida_em = ultima_saida_em - make_interval(days => $2), ultimo_followup_em = ultimo_followup_em - make_interval(days => $2) where id = $1`,
      [contato, n],
    );

  beforeAll(async () => {
    process.env.DATABASE_URL = URL;
    c = await conectar();
    rodar = (await import("@/lib/whatsapp/followup")).rodarFollowup;
  });
  afterAll(async () => {
    await c.query(`delete from whatsapp_contatos where whatsapp = '5521900000010'`);
    await c.end();
  });
  beforeEach(async () => {
    falso.status = "APPROVED";
    falso.criar.mockClear();
    falso.enviados.length = 0;
    await zerar(c);
    await c.query(`delete from whatsapp_contatos`);
    await c.query(`update whatsapp_config set followup_ligado = true, followup_max = 365, followup_modelos = 'r1,r2,r3', modelo_formulario = ''`);
    contato = (
      await c.query(
        `insert into whatsapp_contatos (whatsapp, nome, etapa, followups_enviados, ultima_entrada_em, ultima_saida_em, ultimo_followup_em)
         values ('5521900000010', 'carla souza', 'interessado', 1, now() - interval '5 days', now() - interval '1 day', now() - interval '1 day') returning id`,
      )
    ).rows[0].id;
  });

  it("no 2º contato pergunta se pode encerrar, para de insistir e volta se o cliente escrever", async () => {
    expect((await rodar()).encerramentos).toBe(1);
    expect(falso.enviados).toEqual([{ modelo: "encerrar_atendimento", variaveis: ["Carla"] }]);
    const m = await c.query(`select texto from whatsapp_mensagens where contato_id = $1`, [contato]);
    expect(m.rows[0].texto).toBe("Oi, Carla! Como não tive retorno, posso encerrar o atendimento por aqui?");

    await passarDias(3);
    await rodar();
    expect(falso.enviados).toHaveLength(1);

    // escreveu de novo, foi respondido e sumiu outra vez: o ciclo recomeça
    await c.query(
      `update whatsapp_contatos set followups_enviados = 0, ultima_entrada_em = now() - interval '2 days', ultima_saida_em = now() - interval '47 hours' where id = $1`,
      [contato],
    );
    await rodar();
    expect(falso.enviados.at(-1)?.modelo).toBe("r1");
  });

  it("ainda não existe na Meta: cadastra e segue com o modelo normal", async () => {
    falso.status = "não existe na Meta";
    await rodar();
    expect(falso.criar).toHaveBeenCalledOnce();
    expect(falso.enviados.map((e) => e.modelo)).toEqual(["r2"]);
  });
});
