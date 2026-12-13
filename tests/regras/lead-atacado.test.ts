import { describe, expect, it } from "vitest";
import {
  faltandoAtacado,
  limparRespostasAtacado,
  mensagemWhatsappAtacado,
  perguntasVisiveisAtacado,
  qualificarAtacado,
  type RespostasAtacado,
} from "@/lib/regras/lead-atacado";

const lojistaForte: RespostasAtacado = {
  loja: "funcionando",
  freezer: "sim",
  volume: "5a15",
  prazo: "7dias",
  compra: "distribuidor",
  problemas: ["atraso", "preco"],
  preferencia: "degustacao",
};

describe("perguntas do formulário do atacado", () => {
  it("quem tem loja responde as 7; quem não tem pula freezer e volume", () => {
    expect(perguntasVisiveisAtacado(lojistaForte)).toHaveLength(7);
    expect(perguntasVisiveisAtacado({ loja: "sem_loja" }).map((p) => p.id)).toEqual(["loja", "prazo", "compra", "problemas", "preferencia"]);
  });

  it("aponta o que falta e descarta respostas escondidas ou inventadas", () => {
    expect(faltandoAtacado(lojistaForte)).toEqual([]);
    expect(faltandoAtacado({ ...lojistaForte, problemas: [] })).toEqual(["problemas"]);
    expect(limparRespostasAtacado({ loja: "sem_loja", volume: "40mais", problemas: ["atraso", "hack"], prazo: "xyz" })).toEqual({
      loja: "sem_loja",
      problemas: ["atraso"],
    });
  });
});

describe("pontuação e temperatura do atacado", () => {
  it("loja vendendo, com freezer, volume e pressa é quente e vai direto pro WhatsApp", () => {
    const q = qualificarAtacado(lojistaForte);
    expect(q.pontuacao).toBe(15 + 10 + 22 + 17 + 8 + 5 + 5);
    expect(q).toMatchObject({ temperatura: "quente", rota: "whatsapp" });
  });

  it("nota nunca passa de 100", () => {
    expect(qualificarAtacado({ ...lojistaForte, volume: "40mais", prazo: "imediato", compra: "varias" }).pontuacao).toBe(100);
  });

  it("ainda avaliando ou sem freezer fica no máximo morno", () => {
    expect(qualificarAtacado({ ...lojistaForte, volume: "40mais", prazo: "avaliando" }).temperatura).toBe("morno");
    expect(qualificarAtacado({ ...lojistaForte, freezer: "nao" })).toMatchObject({ temperatura: "morno", rota: "contato" });
  });

  it("sem loja nunca é quente", () => {
    const q = qualificarAtacado({ loja: "sem_loja", prazo: "imediato", compra: "primeiro", problemas: ["sem_fornecedor"], preferencia: "degustacao" });
    expect(q.temperatura).not.toBe("quente");
  });

  it("quem só está planejando e sem pressa recebe o catálogo", () => {
    const q = qualificarAtacado({
      loja: "planejando",
      freezer: "nao",
      volume: "1a4",
      prazo: "avaliando",
      compra: "fixo",
      problemas: ["sem_fornecedor"],
      preferencia: "catalogo",
    });
    expect(q).toMatchObject({ temperatura: "frio", rota: "catalogo" });
  });
});

describe("mensagem pronta do WhatsApp", () => {
  it("resume o que o vendedor precisa saber", () => {
    const m = mensagemWhatsappAtacado({ nome: "Ana", loja: "@acaidaana", cidade: "Nilópolis", respostas: lojistaForte });
    expect(m).toContain("Sou Ana, da @acaidaana (Nilópolis)");
    expect(m).toContain("Vendo por semana: De 5 a 15 caixas.");
    expect(m).toContain("Quero: Agendar uma visita com degustação na minha loja.");
  });
});
