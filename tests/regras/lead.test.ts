import { describe, expect, it } from "vitest";
import {
  canalDaOrigem,
  faltando,
  fbcDoFbclid,
  lerOrigem,
  limparRespostas,
  mensagemWhatsappLead,
  perguntasVisiveis,
  qualificar,
  type Respostas,
} from "@/lib/regras/lead";

const donoForte: Respostas = {
  perfil: "dono_operando",
  servicos: ["gestao", "marketing"],
  plataformas: ["ifood", "99food"],
  lojas: "2-3",
  faturamento: "30a80",
  dor: "vendas",
  investimento: "1000a2000",
  urgencia: "agora",
  decisor: "eu",
};

describe("perguntas do formulário de leads", () => {
  it("dono que já opera responde tudo; quem quer aprender só a situação", () => {
    expect(perguntasVisiveis(donoForte)).toHaveLength(9);
    expect(perguntasVisiveis({ perfil: "aprender" }).map((p) => p.id)).toEqual(["perfil"]);
    expect(perguntasVisiveis({ perfil: "vai_abrir" }).map((p) => p.id)).not.toContain("faturamento");
  });

  it("aponta o que falta responder", () => {
    expect(faltando(donoForte)).toEqual([]);
    expect(faltando({ ...donoForte, servicos: [] })).toEqual(["servicos"]);
  });

  it("descarta respostas de perguntas escondidas e valores inventados", () => {
    const r = limparRespostas({ perfil: "vai_abrir", lojas: "4+", faturamento: "150mais", servicos: ["video", "hack"], dor: "xyz" });
    expect(r).toEqual({ perfil: "vai_abrir", servicos: ["video"] });
  });
});

describe("pontuação e temperatura", () => {
  it("dono com faturamento, verba e pressa é quente e vai direto para o WhatsApp", () => {
    const q = qualificar(donoForte);
    expect(q.pontuacao).toBe(25 + 8 + 5 + 22 + 20 + 10);
    expect(q).toMatchObject({ temperatura: "quente", rota: "whatsapp" });
  });

  it("nota nunca passa de 100", () => {
    expect(qualificar({ ...donoForte, faturamento: "150mais", lojas: "4+", investimento: "2000mais" }).pontuacao).toBe(100);
  });

  it("sem verba é sempre frio, mesmo com nota alta", () => {
    expect(qualificar({ ...donoForte, investimento: "sem_verba" })).toMatchObject({ temperatura: "frio", rota: "conteudo" });
  });

  it("só pesquisando no máximo morno", () => {
    const q = qualificar({ ...donoForte, faturamento: "150mais", lojas: "4+", investimento: "2000mais", urgencia: "pesquisando" });
    expect(q).toMatchObject({ temperatura: "morno", rota: "contato" });
  });

  it("loja pequena com pouca verba é fria", () => {
    const q = qualificar({ ...donoForte, faturamento: "ate10", lojas: "1", investimento: "ate500", urgencia: "trimestre", decisor: "outro" });
    expect(q.temperatura).toBe("frio");
  });

  it("quem vai abrir com verba e pressa fica morno", () => {
    const q = qualificar({ perfil: "vai_abrir", servicos: ["gestao"], dor: "vendas", investimento: "1000a2000", urgencia: "mes", decisor: "eu" });
    expect(q.pontuacao).toBe(10 + 22 + 15 + 10);
    expect(q.temperatura).toBe("morno");
  });

  it("quem quer aprender vai para o conteúdo de formação", () => {
    expect(qualificar({ perfil: "aprender" })).toMatchObject({ rota: "aprender", temperatura: "frio" });
  });
});

describe("origem do lead", () => {
  it("lê UTMs e fbclid do link", () => {
    const o = lerOrigem("utm_source=ig&utm_medium=social&utm_content=link_in_bio&fbclid=ABC&x=1");
    expect(o).toEqual({ utm_source: "ig", utm_medium: "social", utm_content: "link_in_bio", fbclid: "ABC" });
    expect(canalDaOrigem(o)).toBe("instagram");
  });

  it("anúncio pago vira canal anuncio", () => {
    expect(canalDaOrigem(lerOrigem("utm_source=meta&utm_medium=paid&utm_campaign=delivery"))).toBe("anuncio");
    expect(canalDaOrigem(lerOrigem("fbclid=XYZ"))).toBe("meta");
    expect(canalDaOrigem({})).toBe("direto");
  });

  it("monta o _fbc a partir do fbclid", () => {
    expect(fbcDoFbclid("ABC", 1700000000000)).toBe("fb.1.1700000000000.ABC");
    expect(fbcDoFbclid(undefined)).toBeUndefined();
  });
});

it("mensagem pronta do WhatsApp resume as respostas", () => {
  const m = mensagemWhatsappLead({ nome: "Ana", loja: "Burger da Ana", cidade: "Niterói", respostas: donoForte });
  expect(m).toContain("Sou Ana, da Burger da Ana (Niterói)");
  expect(m).toContain("iFood, 99Food");
  expect(m).toContain("Faturamento: De R$ 30 mil a R$ 80 mil");
});
