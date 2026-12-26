import { describe, expect, it } from "vitest";
import { mensagemPedidoCatalogo } from "@/lib/regras/catalogo";
import { avisoDePedido, soAgradeceu } from "@/lib/regras/resposta-pronta";

describe("mensagens que não precisam de IA", () => {
  it("reconhece só despedida e agradecimento", () => {
    for (const t of ["OK obrigado", "Obrigada!", "valeu 👍", "Igualmente", "Ok, muito obrigado!", "obg", "Boa noite, obrigada"]) expect(soAgradeceu([t]), t).toBe(true);
    expect(soAgradeceu(["Igualmente", "Obrigado"])).toBe(true);
  });
  it("deixa para a IA o que pode ser resposta, pergunta ou venda", () => {
    for (const t of ["ok", "sim", "bom dia", "obrigado, quero 3 caixas", "obrigado?", "3", "não obrigado, já comprei", "", "👍"]) expect(soAgradeceu([t]), t).toBe(false);
    expect(soAgradeceu(["OK obrigado", "3"])).toBe(false);
    expect(soAgradeceu([null])).toBe(false);
    expect(soAgradeceu([])).toBe(false);
  });
  it("lê o aviso de pedido do catálogo, mas não se o cliente escreveu algo a mais", () => {
    const m = mensagemPedidoCatalogo({ numero: 1647, loja: "X", itens: [{ nome: "Banana", quantidade: 2 }], tipo: "entrega", data: "2026-12-26", pagamento: "pix", total_centavos: 100, link: "https://s.app/pedir/p/aB3-x_9" });
    expect(avisoDePedido(m)).toEqual({ numero: 1647, codigo: "aB3-x_9", alterado: false });
    expect(avisoDePedido(m.replace("Acabei de fazer o", "Alterei o"))?.alterado).toBe(true);
    expect(avisoDePedido(`${m}\nMas a entrega veio 100 reais`)).toBeNull();
    expect(avisoDePedido("oi")).toBeNull();
  });
});
