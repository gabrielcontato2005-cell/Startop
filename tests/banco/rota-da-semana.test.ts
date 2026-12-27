import type pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { URL, conectar } from "./ajuda";

const falso = vi.hoisted(() => ({ textos: [] as string[], modelos: [] as string[], status: "não existe na Meta", falhar: "" }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/regras/horario", async (real) => ({ ...(await real<typeof import("@/lib/regras/horario")>()), hojeSP: () => "2026-12-28" }));
vi.mock("@/lib/whatsapp/api", () => ({
  MODELO_NAO_EXISTE: "não existe na Meta",
  whatsappConfigurado: () => true,
  statusDoModelo: async () => falso.status,
  criarModelo: async () => (falso.status = "PENDING"),
  enviarTexto: async (para: string) => {
    if (para === falso.falhar) throw new Error("falhou");
    falso.textos.push(para);
    return `t-${Math.random()}`;
  },
  enviarModelo: async (para: string) => {
    falso.modelos.push(para);
    return `m-${Math.random()}`;
  },
}));

describe.skipIf(!URL)("aviso da rota da semana", () => {
  let c: pg.Client;
  let rota: typeof import("@/lib/whatsapp/rota-da-semana");
  const limpar = () => c.query(`delete from whatsapp_contatos where whatsapp like '55249000001%'`);
  beforeAll(async () => {
    process.env.DATABASE_URL = URL;
    c = await conectar();
    rota = await import("@/lib/whatsapp/rota-da-semana");
  });
  afterAll(async () => {
    await limpar();
    await c.end();
  });
  beforeEach(async () => {
    Object.assign(falso, { textos: [], modelos: [], status: "não existe na Meta", falhar: "" });
    await limpar();
    const novo = (fim: string, cidade: string, horas: number, etapa = "interessado") =>
      c.query(`insert into whatsapp_contatos (whatsapp, nome, cidade, etapa, ultima_entrada_em) values ($1, 'Ana', $2, $3, now() - make_interval(hours => $4))`, [`55249000001${fim}`, cidade, etapa, horas]);
    await novo("01", "Angra dos Reis", 1);
    await novo("02", "Paraty", 50);
    await novo("03", "Itaguaí", 1);
    await novo("04", "Angra dos Reis", 1, "nao_incomodar");
    await novo("05", "Angra dos Reis", 1, "fechou");
    await novo("06", "Angra - Frade", 2);
    await c.query(`insert into whatsapp_mensagens (contato_id, direcao, autor, texto, status) select id, 'saida', 'equipe', 'estamos montando uma rota para angra', 'sent' from whatsapp_contatos where whatsapp = '5524900000106'`);
  });

  it("manda uma vez só, na hora para quem escreveu há pouco e depois da aprovação para os outros", async () => {
    const [a, b] = await Promise.all([rota.avisarDaRota("pt_BR"), rota.avisarDaRota("pt_BR")]);
    expect(falso.textos).toEqual(["5524900000101"]);
    expect(a.enviados + b.enviados).toBe(1);
    expect(falso.modelos).toEqual([]);
    expect(a.aguardando).toBe(1);

    falso.status = "APPROVED";
    await rota.avisarDaRota("pt_BR");
    await rota.avisarDaRota("pt_BR");
    expect(falso.modelos).toEqual(["5524900000102"]);
    expect(falso.textos).toHaveLength(1);
  });

  it("quem falhou pode receber de novo", async () => {
    falso.falhar = "5524900000101";
    expect((await rota.avisarDaRota("pt_BR")).erros).toHaveLength(1);
    falso.falhar = "";
    expect((await rota.avisarDaRota("pt_BR")).enviados).toBe(1);
  });
});
