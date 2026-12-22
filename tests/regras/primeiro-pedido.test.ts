import { describe, expect, it } from "vitest";
import { descontoPrimeiroPedido, mesmoEndereco, normalizarRua, PRIMEIRO_PEDIDO } from "@/lib/regras/primeiro-pedido";

describe("promoção do 1º pedido", () => {
  it("R$ 40 no total a partir de 30 caixas, só com direito e com entrega", () => {
    expect(PRIMEIRO_PEDIDO).toMatchObject({ minimo_caixas: 30, desconto_centavos: 4000 });
    expect(descontoPrimeiroPedido(29, true, true)).toBe(0);
    expect(descontoPrimeiroPedido(30, true, true)).toBe(4000);
    expect(descontoPrimeiroPedido(80, true, true)).toBe(4000);
    expect(descontoPrimeiroPedido(30, false, true)).toBe(0);
    expect(descontoPrimeiroPedido(30, true, false)).toBe(0);
  });

  it("acha o mesmo endereço escrito de outro jeito", () => {
    expect(normalizarRua("Av. Brasil")).toBe(normalizarRua("avenida   BRASIL"));
    expect(mesmoEndereco({ logradouro: "Rua São José", numero: "12 A" }, { logradouro: "r. sao jose", numero: "12a" })).toBe(true);
    expect(mesmoEndereco({ logradouro: "Estrada do Contorno", numero: "100" }, { logradouro: "Estr. Contorno", numero: "nº 100" })).toBe(true);
    expect(mesmoEndereco({ cep: "23812-000", numero: "45", logradouro: "" }, { cep: "23812000", numero: "45", logradouro: "outra" })).toBe(true);
  });

  it("não confunde endereços diferentes", () => {
    expect(mesmoEndereco({ logradouro: "Rua São José", numero: "12" }, { logradouro: "Rua São José", numero: "14" })).toBe(false);
    expect(mesmoEndereco({ logradouro: "Rua A", numero: "12" }, { logradouro: "Rua B", numero: "12" })).toBe(false);
    expect(mesmoEndereco({ logradouro: "", numero: "" }, { logradouro: "", numero: "" })).toBe(false);
  });
});
