import { describe, expect, it } from "vitest";
import { ehCodigo, gerarCodigo, linhaDoTempo, mensagemPedidoCatalogo, origemDoPedidoCatalogo, veioDeAnuncio } from "@/lib/regras/catalogo";

describe("catálogo do cliente", () => {
  it("gera código de acompanhamento válido", () => {
    const c = gerarCodigo((n) => Uint8Array.from({ length: n }, (_, i) => i * 37));
    expect(c).toHaveLength(10);
    expect(ehCodigo(c)).toBe(true);
    expect(ehCodigo("../etc")).toBe(false);
    expect(ehCodigo("ABCDEFGHJK")).toBe(false);
  });

  it("marca a origem da venda", () => {
    expect(veioDeAnuncio({ fbclid: "x" })).toBe(true);
    expect(veioDeAnuncio({ utm_source: "facebook", utm_medium: "paid" })).toBe(true);
    expect(veioDeAnuncio({ utm_source: "instagram" })).toBe(false);
    expect(origemDoPedidoCatalogo({ fbclid: "x" }, true)).toBe("recorrente");
    expect(origemDoPedidoCatalogo({ fbclid: "x" }, false)).toBe("trafego");
    expect(origemDoPedidoCatalogo({}, false)).toBeNull();
  });

  it("monta a linha do tempo da entrega e da retirada", () => {
    expect(linhaDoTempo("novo", "entrega").atual).toBe(0);
    expect(linhaDoTempo("saiu_para_entrega", "entrega").atual).toBe(3);
    expect(linhaDoTempo("aguardando_retirada", "retirada").atual).toBe(3);
    expect(linhaDoTempo("entregue", "retirada").atual).toBe(4);
    expect(linhaDoTempo("cancelado", "entrega").atual).toBe(-1);
  });

  it("escreve a mensagem do WhatsApp", () => {
    const m = mensagemPedidoCatalogo({
      numero: 1300, loja: "Açaí da Praça", itens: [{ nome: "Banana 10 L", quantidade: 3 }], tipo: "entrega",
      data: "2026-12-17", pagamento: "pix", total_centavos: 29400, link: "https://x/pedir/p/abc",
    });
    expect(m).toContain("pedido nº 1300");
    expect(m).toContain("3x Banana 10 L");
    expect(m).toContain("17/12/2026 · Pix");
    expect(m).toContain("https://x/pedir/p/abc");
  });
});

describe("foto da caixa", () => {
  it("escolhe a caixa certa pela linha", async () => {
    const { fotoDaCaixa } = await import("@/lib/regras/catalogo");
    expect(fotoDaCaixa({ linha: "Sorvete premium", sabor: "Creme de tapioca", categoria: "sorvete" })).toContain("tapioca");
    expect(fotoDaCaixa({ linha: "Açaí mesclado", sabor: "Ninho", categoria: "acai" })).toContain("acai-mesclado");
    expect(fotoDaCaixa({ linha: "Açaí tradicional", sabor: "Cupuaçu", categoria: "acai" })).toContain("acai-tradicional");
    expect(fotoDaCaixa({ linha: "Sorvete tradicional", sabor: "Flocos", categoria: "sorvete" })).toContain("sorvete-tradicional");
    expect(fotoDaCaixa({ linha: "Colheres", sabor: "Colher longa", categoria: "outros" })).toBeNull();
  });
});

describe("vídeo do Instagram", () => {
  it("monta o endereço de incorporação", async () => {
    const { embedInstagram } = await import("@/lib/regras/catalogo");
    expect(embedInstagram("https://www.instagram.com/reel/Dg5y2BVSkt3/")).toBe("https://www.instagram.com/reel/Dg5y2BVSkt3/embed/");
    expect(embedInstagram("https://www.instagram.com/distribuidora_startopcostav/reel/Dg5y2BVSkt3/")).toBe("https://www.instagram.com/reel/Dg5y2BVSkt3/embed/");
    expect(embedInstagram("https://x.supabase.co/storage/v1/object/public/catalogo/a/video.mp4")).toBeNull();
    expect(embedInstagram(null)).toBeNull();
  });
});
