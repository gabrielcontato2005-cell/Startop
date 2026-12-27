import { describe, expect, it } from "vitest";
import { totalFoiMostrado } from "@/lib/regras/pedido-do-robo";

describe("total que o cliente viu", () => {
  it("reconhece as formas de escrever e não confunde com outro valor", () => {
    expect(totalFoiMostrado(48800, ["Total *R$ 488,00*. Posso fazer?"])).toBe(true);
    expect(totalFoiMostrado(48800, [null, "fica R$488, tudo bem?"])).toBe(true);
    expect(totalFoiMostrado(157500, ["dá R$ 1.575."])).toBe(true);
    expect(totalFoiMostrado(4800, ["fica R$ 488"])).toBe(false);
    expect(totalFoiMostrado(48800, ["fica R$ 488,50"])).toBe(false);
    expect(totalFoiMostrado(48800, ["fica R$ 4.488"])).toBe(false);
    expect(totalFoiMostrado(48800, [])).toBe(false);
  });
});
