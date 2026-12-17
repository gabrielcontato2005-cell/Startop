// Formulário de leads do atacado StarTop (/atacado): quem quer comprar caixas de açaí e baldes de sorvete para revender.
// Regras puras (sem banco nem navegador), no mesmo formato do formulário da Ápice (lib/regras/lead.ts).

import type { Opcao } from "./lead";

export type CampoAtacado = "loja" | "freezer" | "volume" | "prazo" | "compra" | "problemas" | "preferencia";

export type PerguntaAtacado = {
  id: CampoAtacado;
  titulo: string;
  ajuda?: string;
  multipla?: boolean;
  /** Opções que não combinam com as outras numa pergunta de várias respostas (ex.: "não tenho fornecedor"). */
  exclusivas?: string[];
  opcoes: Opcao[];
  mostrar?: (r: RespostasAtacado) => boolean;
  /** Foto da etapa, em public/ (ex.: "/atacado/loja.jpg"). Sem ela a pergunta aparece só com texto. */
  imagem?: string;
  /** "quadrada" para foto 1:1 (pessoa + produto), que não pode ser cortada em faixa larga. */
  formato?: "quadrada";
};

export type RespostasAtacado = Partial<Record<CampoAtacado, string | string[]>>;

const temOuVaiTerLoja = (r: RespostasAtacado) => r.loja !== "sem_loja";

// Mesmas perguntas do formulário de referência que o gabriel mandou (2026-12-13), reescritas para vender:
// cada título fala do ganho do lojista e cada ajuda traz uma prova da StarTop (distribuidora na região, frota, degustação).
export const PERGUNTAS_ATACADO: PerguntaAtacado[] = [
  {
    id: "loja",
    imagem: "/atacado/loja.jpg",
    formato: "quadrada",
    titulo: "Você já tem sua loja de açaí ou sorvete?",
    ajuda: "Atendemos de quem está abrindo a primeira loja a quem já vende muito.",
    opcoes: [
      { valor: "funcionando", rotulo: "Sim, já está vendendo", pontos: 15 },
      { valor: "inaugurando", rotulo: "Vou inaugurar nos próximos dias ou semanas", pontos: 12 },
      { valor: "planejando", rotulo: "Estou planejando abrir", pontos: 5 },
      { valor: "sem_loja", rotulo: "Ainda não tenho loja", pontos: 0 },
    ],
  },
  {
    id: "freezer",
    imagem: "/atacado/freezer.jpg",
    titulo: "Você tem freezer para guardar os produtos?",
    ajuda: "Açaí e sorvete chegam congelados no caminhão da distribuidora, prontos para ir direto pro freezer.",
    mostrar: temOuVaiTerLoja,
    opcoes: [
      { valor: "sim", rotulo: "Sim, tenho freezer", pontos: 10 },
      { valor: "adquirindo", rotulo: "Ainda não, mas estou comprando", pontos: 6 },
      { valor: "nao", rotulo: "Não tenho", pontos: 0 },
    ],
  },
  {
    id: "volume",
    imagem: "/atacado/volume.jpg",
    titulo: "Quantas caixas de açaí ou sorvete você vende por semana?",
    ajuda: "Se ainda vai abrir, chute quanto espera vender. Isso define o melhor preço para você.",
    mostrar: temOuVaiTerLoja,
    opcoes: [
      { valor: "1a4", rotulo: "De 1 a 4 caixas", pontos: 10 },
      { valor: "5a15", rotulo: "De 5 a 15 caixas", pontos: 22 },
      { valor: "16a25", rotulo: "De 16 a 25 caixas", pontos: 30 },
      { valor: "26a40", rotulo: "De 26 a 40 caixas", pontos: 35 },
      { valor: "40mais", rotulo: "Mais de 40 caixas", pontos: 35 },
    ],
  },
  {
    id: "prazo",
    imagem: "/atacado/prazo.jpg",
    titulo: "Quando você quer receber seu primeiro pedido?",
    ajuda: "Frota própria, entrega em todo o estado do Rio.",
    opcoes: [
      { valor: "imediato", rotulo: "O quanto antes", pontos: 20 },
      { valor: "7dias", rotulo: "Nos próximos 7 dias", pontos: 17 },
      { valor: "30dias", rotulo: "Em até 30 dias", pontos: 10 },
      { valor: "avaliando", rotulo: "Ainda estou avaliando", pontos: 0 },
    ],
  },
  {
    id: "compra",
    imagem: "/atacado/compra.jpg",
    formato: "quadrada",
    titulo: "De quem você compra hoje?",
    ajuda: "Com a StarTop Costa Verde você compra direto da distribuidora, sem atravessador.",
    opcoes: [
      { valor: "fixo", rotulo: "Tenho um fornecedor fixo", pontos: 5 },
      { valor: "distribuidor", rotulo: "Compro de um distribuidor", pontos: 8 },
      { valor: "varias", rotulo: "Compro de fábricas diferentes", pontos: 10 },
      { valor: "primeiro", rotulo: "Estou buscando meu primeiro fornecedor", pontos: 10 },
    ],
  },
  {
    id: "problemas",
    imagem: "/atacado/problemas.jpg",
    titulo: "O que mais te dá dor de cabeça com fornecedor hoje?",
    ajuda: "Marque quantos quiser. É exatamente isso que a gente resolve.",
    multipla: true,
    exclusivas: ["sem_fornecedor"],
    opcoes: [
      { valor: "atraso", rotulo: "Entrega atrasa e a loja fica sem produto" },
      { valor: "falta", rotulo: "Falta sabor ou falta estoque" },
      { valor: "some", rotulo: "O fornecedor some e não responde" },
      { valor: "preco", rotulo: "Preço alto, sobra pouco no copo" },
      { valor: "sem_fornecedor", rotulo: "Não tenho fornecedor no momento" },
    ],
  },
  {
    id: "preferencia",
    imagem: "/atacado/preferencia.jpg",
    titulo: "Qual é o próximo passo que você prefere?",
    ajuda: "Nossa equipe visita lojas todos os dias para degustação.",
    opcoes: [
      { valor: "degustacao", rotulo: "Agendar uma visita com degustação na minha loja", pontos: 5 },
      { valor: "entrega", rotulo: "Tirar dúvidas sobre entrega e prazo", pontos: 4 },
      { valor: "minimo", rotulo: "Saber a quantidade mínima por pedido", pontos: 4 },
      { valor: "catalogo", rotulo: "Receber o catálogo com produtos e preços", pontos: 2 },
    ],
  },
];

export const perguntasVisiveisAtacado = (r: RespostasAtacado) => PERGUNTAS_ATACADO.filter((p) => !p.mostrar || p.mostrar(r));

/** Tira respostas de perguntas que deixaram de aparecer e valores que não existem. */
export function limparRespostasAtacado(r: RespostasAtacado): RespostasAtacado {
  const visiveis = new Set(perguntasVisiveisAtacado(r).map((p) => p.id));
  const limpo: RespostasAtacado = {};
  for (const p of PERGUNTAS_ATACADO) {
    const v = r[p.id];
    if (!visiveis.has(p.id) || v == null) continue;
    const validos = new Set(p.opcoes.map((o) => o.valor));
    if (p.multipla) {
      const lista = (Array.isArray(v) ? v : [v]).filter((x) => validos.has(x));
      if (lista.length) limpo[p.id] = [...new Set(lista)];
    } else if (typeof v === "string" && validos.has(v)) {
      limpo[p.id] = v;
    }
  }
  return limpo;
}

export function faltandoAtacado(r: RespostasAtacado): CampoAtacado[] {
  return perguntasVisiveisAtacado(r)
    .filter((p) => {
      const v = r[p.id];
      return v == null || (Array.isArray(v) && v.length === 0);
    })
    .map((p) => p.id);
}

export type TemperaturaAtacado = "quente" | "morno" | "frio";
/** whatsapp: fala agora com o vendedor; contato: a equipe chama; catalogo: recebe a tabela e segue a distribuidora. */
export type RotaAtacado = "whatsapp" | "contato" | "catalogo";

export type QualificacaoAtacado = { pontuacao: number; temperatura: TemperaturaAtacado; rota: RotaAtacado; motivo: string };

export const LIMITE_QUENTE_ATACADO = 60;
export const LIMITE_MORNO_ATACADO = 35;

function pontosDe(id: CampoAtacado, r: RespostasAtacado) {
  const v = r[id];
  if (typeof v !== "string") return 0;
  return PERGUNTAS_ATACADO.find((p) => p.id === id)?.opcoes.find((o) => o.valor === v)?.pontos ?? 0;
}

/**
 * Nota de 0 a 100. Pesos: volume 35, prazo 20, loja 15, freezer 10, como compra 10, próximo passo 5,
 * e 5 para quem marcou alguma dor real com o fornecedor atual (motivo concreto para trocar).
 */
export function qualificarAtacado(entrada: RespostasAtacado): QualificacaoAtacado {
  const r = limparRespostasAtacado(entrada);
  let pontos = (["loja", "freezer", "volume", "prazo", "compra", "preferencia"] as const).reduce((s, id) => s + pontosDe(id, r), 0);
  const problemas = Array.isArray(r.problemas) ? r.problemas : [];
  if (problemas.some((p) => p !== "sem_fornecedor")) pontos += 5;
  const pontuacao = Math.max(0, Math.min(100, pontos));

  let temperatura: TemperaturaAtacado =
    pontuacao >= LIMITE_QUENTE_ATACADO ? "quente" : pontuacao >= LIMITE_MORNO_ATACADO ? "morno" : "frio";
  let motivo = `Nota ${pontuacao}`;
  // travas: sem loja nem plano não é quente; ainda avaliando ou sem freezer, no máximo morno
  if (r.loja === "sem_loja" && temperatura !== "frio") {
    temperatura = "morno";
    motivo = "Ainda não tem loja";
  } else if (temperatura === "quente" && r.prazo === "avaliando") {
    temperatura = "morno";
    motivo = "Nota alta, mas ainda avaliando";
  } else if (temperatura === "quente" && r.freezer === "nao") {
    temperatura = "morno";
    motivo = "Nota alta, mas sem freezer";
  }

  const rota: RotaAtacado = temperatura === "quente" ? "whatsapp" : temperatura === "morno" ? "contato" : "catalogo";
  return { pontuacao, temperatura, rota, motivo };
}

export function rotuloRespostaAtacado(id: CampoAtacado, valor: string | string[] | undefined): string {
  if (valor == null) return "";
  const p = PERGUNTAS_ATACADO.find((x) => x.id === id);
  const lista = Array.isArray(valor) ? valor : [valor];
  return lista.map((v) => p?.opcoes.find((o) => o.valor === v)?.rotulo ?? v).join(", ");
}

/** Mensagem pronta que o lead manda no WhatsApp: o vendedor já sabe o que oferecer sem perguntar de novo. */
export function mensagemWhatsappAtacado(d: { nome: string; loja?: string | null; cidade?: string | null; respostas: RespostasAtacado }) {
  const r = d.respostas;
  const linhas = [
    `Oi! Sou ${d.nome}${d.loja ? `, da ${d.loja}` : ""}${d.cidade ? ` (${d.cidade})` : ""}. Preenchi o formulário do atacado StarTop.`,
  ];
  if (r.loja) linhas.push(`Loja: ${rotuloRespostaAtacado("loja", r.loja)}.`);
  if (r.volume) linhas.push(`Vendo por semana: ${rotuloRespostaAtacado("volume", r.volume)}.`);
  if (r.prazo) linhas.push(`Primeiro pedido: ${rotuloRespostaAtacado("prazo", r.prazo)}.`);
  if (r.problemas) linhas.push(`Hoje sofro com: ${rotuloRespostaAtacado("problemas", r.problemas)}.`);
  if (r.preferencia) linhas.push(`Quero: ${rotuloRespostaAtacado("preferencia", r.preferencia)}.`);
  return linhas.join("\n");
}
