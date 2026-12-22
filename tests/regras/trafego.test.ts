import { describe, expect, it } from "vitest";
import {
  chaveDoLead,
  custoTexto,
  metricasVideo,
  montarAnuncio,
  orcamentoDaCampanha,
  periodoAnterior,
  variacao,
  resultadoDaLinha,
  resumirPorSegmento,
  segmentoDoObjetivo,
  veredito,
  type LinhaInsight,
} from "@/lib/regras/trafego";
import { exemploTrafego } from "@/lib/regras/trafego-exemplo";

const linha = (x: Partial<LinhaInsight>): LinhaInsight => ({
  ad_id: "1",
  ad_name: "Anúncio",
  campaign_id: "10",
  campaign_name: "camp",
  objective: "OUTCOME_LEADS",
  spend: "50",
  impressions: "5000",
  reach: "4000",
  frequency: "1.25",
  inline_link_clicks: "80",
  inline_link_click_ctr: "1.6",
  ...x,
});

describe("objetivo → segmento", () => {
  it.each([
    ["OUTCOME_SALES", "vendas"],
    ["OUTCOME_LEADS", "leads"],
    ["OUTCOME_ENGAGEMENT", "engajamento"],
    ["OUTCOME_AWARENESS", "reconhecimento"],
    ["OUTCOME_TRAFFIC", "trafego"],
    ["OUTCOME_APP_PROMOTION", "app"],
    [undefined, "trafego"],
  ])("%s → %s", (obj, seg) => expect(segmentoDoObjetivo(obj)).toBe(seg));
});

describe("resultado de cada objetivo", () => {
  it("leads não somam o mesmo lead em vários tipos de ação", () => {
    const r = resultadoDaLinha(
      linha({
        actions: [
          { action_type: "lead", value: "7" },
          { action_type: "offsite_conversion.fb_pixel_lead", value: "7" },
        ],
      }),
    );
    expect(r).toEqual({ nome: "leads", quantidade: 7 });
  });

  it("vendas contam compras", () => {
    expect(resultadoDaLinha(linha({ objective: "OUTCOME_SALES", actions: [{ action_type: "purchase", value: "3" }] }))).toEqual({ nome: "compras", quantidade: 3 });
  });

  it("reconhecimento conta alcance", () => {
    expect(resultadoDaLinha(linha({ objective: "OUTCOME_AWARENESS" }))).toEqual({ nome: "pessoas alcançadas", quantidade: 4000 });
  });

  it("visita ao perfil usa a ação do Instagram ou cai para clique no link", () => {
    expect(resultadoDaLinha(linha({ objective: "OUTCOME_TRAFFIC", optimization_goal: "PROFILE_VISIT", actions: [{ action_type: "instagram_profile_visit", value: "12" }] }))).toEqual({
      nome: "visitas ao perfil",
      quantidade: 12,
    });
    expect(resultadoDaLinha(linha({ objective: "OUTCOME_TRAFFIC", optimization_goal: "PROFILE_VISIT" }))).toEqual({ nome: "cliques no link", quantidade: 80 });
  });

  it("engajamento prefere seguidores quando existem", () => {
    expect(resultadoDaLinha(linha({ objective: "OUTCOME_ENGAGEMENT", actions: [{ action_type: "post_engagement", value: "90" }, { action_type: "onsite_conversion.follow", value: "8" }] }))).toEqual({
      nome: "seguidores",
      quantidade: 8,
    });
  });
});

describe("vídeo", () => {
  it("gancho é 3 s ÷ impressões", () => {
    const v = metricasVideo(
      linha({ actions: [{ action_type: "video_view", value: "1500" }], video_p25_watched_actions: [{ action_type: "video_view", value: "1000" }] }),
    );
    expect(v?.gancho).toBeCloseTo(0.3);
    expect(v?.retencao[0]).toBeCloseTo(0.2);
  });
  it("sem vídeo devolve null", () => expect(metricasVideo(linha({}))).toBeNull());
});

describe("veredito", () => {
  const anuncio = (x: Partial<LinhaInsight>, leads = 0) =>
    montarAnuncio(linha(x), { status: "ACTIVE", miniatura: null, video: false }, { total: leads, quentes: leads });

  it("não julga antes de gastar 2x o custo médio", () => {
    expect(veredito(anuncio({ spend: "12", actions: [{ action_type: "lead", value: "1" }] }), 10).tipo).toBe("aprendendo");
  });
  it("pausa quem gastou bastante sem resultado", () => {
    expect(veredito(anuncio({ spend: "60", actions: [] }), 10).tipo).toBe("pausar");
  });
  it("pausa quem custa mais que o dobro da média com CTR baixo", () => {
    expect(veredito(anuncio({ spend: "100", inline_link_click_ctr: "0.6", actions: [{ action_type: "lead", value: "4" }] }), 10).tipo).toBe("pausar");
  });
  it("escala quem tem 3+ resultados a 70% da média ou menos", () => {
    expect(veredito(anuncio({ spend: "40", actions: [{ action_type: "lead", value: "8" }] }), 10).tipo).toBe("escalar");
  });
  it("manda renovar criativo com frequência alta", () => {
    const v = veredito(anuncio({ spend: "100", frequency: "3.8", actions: [{ action_type: "lead", value: "10" }] }), 10);
    expect(v.tipo).toBe("trocar");
    expect(v.porque).toContain("frequência");
  });
});

describe("orçamento por campanha", () => {
  const ad = (id: string, x: Partial<LinhaInsight>) => {
    const a = montarAnuncio(linha({ ad_id: id, campaign_id: "c1", campaign_name: "Leads", ...x }), { status: "ACTIVE", miniatura: null, video: false }, undefined);
    return { ...a, veredito: veredito(a, 5) };
  };
  it("mantém enquanto aprende (menos de 5 resultados)", () => {
    expect(orcamentoDaCampanha([ad("1", { spend: "10", actions: [{ action_type: "lead", value: "2" }] })]).tipo).toBe("aprendendo");
  });
  it("segura a verba quando metade está em anúncio para pausar", () => {
    const r = orcamentoDaCampanha([ad("1", { spend: "60", actions: [] }), ad("2", { spend: "20", actions: [{ action_type: "lead", value: "6" }] })]);
    expect(r.tipo).toBe("reduzir");
  });
  it("aumenta quando o custo caiu contra o período anterior e o público está fresco", () => {
    const r = orcamentoDaCampanha([ad("1", { spend: "40", frequency: "1.4", actions: [{ action_type: "lead", value: "10" }] })], 5);
    expect(r.tipo).toBe("aumentar");
    expect(r.porque).toContain("20%");
  });
  it("mantém quando o custo subiu mais de 15%", () => {
    expect(orcamentoDaCampanha([ad("1", { spend: "60", frequency: "1.4", actions: [{ action_type: "lead", value: "10" }] })], 4).tipo).toBe("manter");
  });
  it("mantém com frequência alta, mesmo barato", () => {
    const r = orcamentoDaCampanha([ad("1", { spend: "40", frequency: "2.8", actions: [{ action_type: "lead", value: "10" }] })], 5);
    expect(r.tipo).toBe("manter");
    expect(r.porque).toContain("criativo novo");
  });
});

describe("lead ↔ anúncio", () => {
  const ads = [
    { id: "111", nome: "Reel casquinha", campanhaId: "9", campanha: "atacado" },
    { id: "222", nome: "Foto caixas", campanhaId: "9", campanha: "atacado" },
    { id: "333", nome: "Reel perfil", campanhaId: "8", campanha: "perfil" },
  ];
  it("pelo id do anúncio no utm_content", () => expect(chaveDoLead("222", null, ads)).toBe("222"));
  it("pelo nome do anúncio, sem diferenciar maiúscula", () => expect(chaveDoLead("reel CASQUINHA", null, ads)).toBe("111"));
  it("pela campanha só se ela tiver um anúncio", () => {
    expect(chaveDoLead(null, "perfil", ads)).toBe("333");
    expect(chaveDoLead(null, "atacado", ads)).toBeNull();
  });
});

describe("placar com os dados de exemplo", () => {
  it("separa por objetivo e põe o anúncio mais barato em primeiro", () => {
    const { linhas, info } = exemploTrafego("7d");
    const segs = resumirPorSegmento(linhas.map((l) => montarAnuncio(l, info.get(l.ad_id), undefined)));
    expect(segs.map((s) => s.segmento)).toEqual(["vendas", "leads", "trafego", "engajamento", "reconhecimento"]);
    const leads = segs.find((s) => s.segmento === "leads")!;
    expect(leads.anuncios[0].nome).toBe("Reel dono com a casquinha");
    expect(leads.anuncios.at(-1)?.veredito.tipo).toBe("pausar");
  });
});

it("alcance mostra custo por mil", () => {
  expect(custoTexto(0.005, "pessoas alcançadas")).toMatch(/5,00 por mil pessoas alcançadas/);
  expect(custoTexto(6, "leads")).toMatch(/6,00 por lead/);
});

describe("período anterior", () => {
  it("hoje compara com ontem; 7 dias com os 7 antes", () => {
    expect(periodoAnterior("hoje", "2026-12-14")).toEqual({ since: "2026-12-13", until: "2026-12-13" });
    expect(periodoAnterior("7d", "2026-12-14")).toEqual({ since: "2026-11-30", until: "2026-12-06" });
    expect(periodoAnterior("tudo", "2026-12-14")).toBeNull();
  });
  it("variação", () => {
    expect(variacao(120, 100)).toBeCloseTo(0.2);
    expect(variacao(5, 0)).toBeNull();
  });
});
