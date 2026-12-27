import { describe, expect, it } from "vitest";
import { digitosDaBusca, palavrasDaBusca } from "@/lib/regras/busca";

describe("busca de pedidos", () => {
  it("ignora acento, maiúscula e espaço sobrando", () => {
    expect(palavrasDaBusca("  Açaí  da BIA ")).toEqual(["acai", "da", "bia"]);
    expect(palavrasDaBusca("   ")).toEqual([]);
  });
  it("telefone ou número do pedido, só quando não tem letra", () => {
    expect(digitosDaBusca("(21) 97625-0055")).toBe("21976250055");
    expect(digitosDaBusca("1585")).toBe("1585");
    expect(digitosDaBusca("Loja 7")).toBe("");
  });
});
