// Formulário de qualificação de leads da Ápice: perguntas, pontuação e para onde cada lead vai.
// Regras puras (sem banco nem navegador) para dar para testar e ajustar os pesos num lugar só.

export type Opcao = { valor: string; rotulo: string; pontos?: number };

export type Pergunta = {
  id: CampoResposta;
  titulo: string;
  ajuda?: string;
  multipla?: boolean;
  opcoes: Opcao[];
  /** Só aparece quando esta função devolve true (ex.: lojas só para quem já opera). */
  mostrar?: (r: Respostas) => boolean;
};

export type CampoResposta =
  | "perfil"
  | "servicos"
  | "plataformas"
  | "lojas"
  | "faturamento"
  | "dor"
  | "investimento"
  | "urgencia"
  | "decisor";

export type Respostas = Partial<Record<CampoResposta, string | string[]>>;

const operaHoje = (r: Respostas) => r.perfil === "dono_operando";
const naoEhAluno = (r: Respostas) => r.perfil !== "aprender";

export const PERGUNTAS: Pergunta[] = [
  {
    id: "perfil",
    titulo: "Qual é a sua situação hoje?",
    opcoes: [
      { valor: "dono_operando", rotulo: "Tenho restaurante ou loja de delivery funcionando" },
      { valor: "vai_abrir", rotulo: "Vou abrir meu delivery em breve" },
      { valor: "outro_negocio", rotulo: "Tenho outro tipo de negócio (quero marketing ou vídeo)" },
      { valor: "aprender", rotulo: "Quero aprender a trabalhar com gestão de delivery" },
    ],
  },
  {
    id: "servicos",
    titulo: "Com o que a Ápice pode te ajudar?",
    ajuda: "Pode marcar mais de um.",
    multipla: true,
    mostrar: naoEhAluno,
    opcoes: [
      { valor: "gestao", rotulo: "Gestão da loja no iFood, 99Food e Keeta" },
      { valor: "marketing", rotulo: "Marketing e tráfego pago" },
      { valor: "video", rotulo: "Edição de vídeo e conteúdo para redes" },
      { valor: "diagnostico", rotulo: "Ainda não sei, quero um diagnóstico" },
    ],
  },
  {
    id: "plataformas",
    titulo: "Em quais plataformas a sua loja está hoje?",
    ajuda: "Pode marcar mais de um.",
    multipla: true,
    mostrar: operaHoje,
    opcoes: [
      { valor: "ifood", rotulo: "iFood" },
      { valor: "99food", rotulo: "99Food" },
      { valor: "keeta", rotulo: "Keeta" },
      { valor: "proprio", rotulo: "Delivery próprio / WhatsApp" },
      { valor: "nenhuma", rotulo: "Ainda em nenhuma" },
    ],
  },
  {
    id: "lojas",
    titulo: "Quantas lojas (ou marcas) você tem?",
    mostrar: operaHoje,
    opcoes: [
      { valor: "1", rotulo: "1 loja", pontos: 5 },
      { valor: "2-3", rotulo: "2 ou 3", pontos: 8 },
      { valor: "4+", rotulo: "4 ou mais", pontos: 10 },
    ],
  },
  {
    id: "faturamento",
    titulo: "Quanto o negócio fatura por mês, em média?",
    ajuda: "Só para a gente indicar o plano certo. Ninguém além da equipe vê.",
    mostrar: (r) => r.perfil === "dono_operando" || r.perfil === "outro_negocio",
    opcoes: [
      { valor: "ate10", rotulo: "Até R$ 10 mil", pontos: 5 },
      { valor: "10a30", rotulo: "De R$ 10 mil a R$ 30 mil", pontos: 15 },
      { valor: "30a80", rotulo: "De R$ 30 mil a R$ 80 mil", pontos: 25 },
      { valor: "80a150", rotulo: "De R$ 80 mil a R$ 150 mil", pontos: 30 },
      { valor: "150mais", rotulo: "Mais de R$ 150 mil", pontos: 30 },
      { valor: "nao_sei", rotulo: "Prefiro não dizer", pontos: 10 },
    ],
  },
  {
    id: "dor",
    titulo: "O que mais te incomoda hoje?",
    mostrar: naoEhAluno,
    opcoes: [
      { valor: "vendas", rotulo: "Vendo pouco, a loja não aparece" },
      { valor: "avaliacao", rotulo: "Nota baixa e reclamações" },
      { valor: "margem", rotulo: "Vendo, mas sobra pouco (taxas, CMV, promoção)" },
      { valor: "cardapio", rotulo: "Cardápio e fotos fracos" },
      { valor: "tempo", rotulo: "Não tenho tempo para cuidar do delivery" },
      { valor: "conteudo", rotulo: "Preciso de conteúdo e vídeo que vendam" },
    ],
  },
  {
    id: "investimento",
    titulo: "Quanto você pode investir por mês para ter alguém cuidando disso?",
    ajuda: "Sem contar a verba de anúncio.",
    mostrar: naoEhAluno,
    opcoes: [
      { valor: "ate500", rotulo: "Até R$ 500", pontos: 5 },
      { valor: "500a1000", rotulo: "De R$ 500 a R$ 1.000", pontos: 15 },
      { valor: "1000a2000", rotulo: "De R$ 1.000 a R$ 2.000", pontos: 22 },
      { valor: "2000mais", rotulo: "Mais de R$ 2.000", pontos: 25 },
      { valor: "sem_verba", rotulo: "No momento não tenho verba", pontos: 0 },
    ],
  },
  {
    id: "urgencia",
    titulo: "Para quando você quer resolver isso?",
    mostrar: naoEhAluno,
    opcoes: [
      { valor: "agora", rotulo: "Quero começar esta semana", pontos: 20 },
      { valor: "mes", rotulo: "Ainda este mês", pontos: 15 },
      { valor: "trimestre", rotulo: "Nos próximos 3 meses", pontos: 7 },
      { valor: "pesquisando", rotulo: "Só estou pesquisando", pontos: 0 },
    ],
  },
  {
    id: "decisor",
    titulo: "Quem decide a contratação?",
    mostrar: naoEhAluno,
    opcoes: [
      { valor: "eu", rotulo: "Eu decido", pontos: 10 },
      { valor: "socio", rotulo: "Eu e meu sócio(a)", pontos: 7 },
      { valor: "outro", rotulo: "Outra pessoa decide", pontos: 2 },
    ],
  },
];

export const perguntasVisiveis = (r: Respostas) => PERGUNTAS.filter((p) => !p.mostrar || p.mostrar(r));

/** Tira respostas de perguntas que deixaram de aparecer (ex.: mudou o perfil depois de responder lojas). */
export function limparRespostas(r: Respostas): Respostas {
  const visiveis = new Set(perguntasVisiveis(r).map((p) => p.id));
  const limpo: Respostas = {};
  for (const p of PERGUNTAS) {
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

/** Lista das perguntas visíveis ainda sem resposta. */
export function faltando(r: Respostas): CampoResposta[] {
  return perguntasVisiveis(r)
    .filter((p) => {
      const v = r[p.id];
      return v == null || (Array.isArray(v) && v.length === 0);
    })
    .map((p) => p.id);
}

export type Temperatura = "quente" | "morno" | "frio";
export type Rota = "whatsapp" | "contato" | "conteudo" | "aprender";

export type Qualificacao = { pontuacao: number; temperatura: Temperatura; rota: Rota; motivo: string };

export const LIMITE_QUENTE = 65;
export const LIMITE_MORNO = 40;

function pontosDe(id: CampoResposta, r: Respostas) {
  const v = r[id];
  if (typeof v !== "string") return 0;
  return PERGUNTAS.find((p) => p.id === id)?.opcoes.find((o) => o.valor === v)?.pontos ?? 0;
}

/**
 * Nota de 0 a 100. Pesos: faturamento 30, investimento 25, urgência 20, lojas 10, decisor 10, já estar em
 * app de delivery 5. Quem vai abrir ou tem outro negócio ganha uma base no lugar do que não foi perguntado.
 */
export function qualificar(entrada: Respostas): Qualificacao {
  const r = limparRespostas(entrada);
  if (r.perfil === "aprender") {
    return { pontuacao: 0, temperatura: "frio", rota: "aprender", motivo: "Quer aprender, não contratar" };
  }

  let pontos = pontosDe("investimento", r) + pontosDe("urgencia", r) + pontosDe("decisor", r);
  if (r.perfil === "dono_operando") {
    pontos += pontosDe("faturamento", r) + pontosDe("lojas", r);
    const plataformas = Array.isArray(r.plataformas) ? r.plataformas : [];
    if (plataformas.some((p) => p === "ifood" || p === "99food" || p === "keeta")) pontos += 5;
  } else if (r.perfil === "outro_negocio") {
    pontos += pontosDe("faturamento", r) + 5;
  } else if (r.perfil === "vai_abrir") {
    pontos += 10;
  }
  const pontuacao = Math.max(0, Math.min(100, pontos));

  let temperatura: Temperatura = pontuacao >= LIMITE_QUENTE ? "quente" : pontuacao >= LIMITE_MORNO ? "morno" : "frio";
  let motivo = `Nota ${pontuacao}`;
  // travas: sem verba nunca é quente nem morno; só pesquisando no máximo morno
  if (r.investimento === "sem_verba") {
    temperatura = "frio";
    motivo = "Sem verba no momento";
  } else if (r.urgencia === "pesquisando" && temperatura === "quente") {
    temperatura = "morno";
    motivo = "Nota alta, mas só pesquisando";
  }

  const rota: Rota = temperatura === "quente" ? "whatsapp" : temperatura === "morno" ? "contato" : "conteudo";
  return { pontuacao, temperatura, rota, motivo };
}

export function rotuloResposta(id: CampoResposta, valor: string | string[] | undefined): string {
  if (valor == null) return "";
  const p = PERGUNTAS.find((x) => x.id === id);
  const lista = Array.isArray(valor) ? valor : [valor];
  return lista.map((v) => p?.opcoes.find((o) => o.valor === v)?.rotulo ?? v).join(", ");
}

/** Mensagem que o lead quente já manda pronta no WhatsApp: a equipe sabe com quem fala sem perguntar de novo. */
export function mensagemWhatsappLead(d: { nome: string; loja?: string | null; cidade?: string | null; respostas: Respostas }) {
  const r = d.respostas;
  const linhas = [
    `Oi! Sou ${d.nome}${d.loja ? `, da ${d.loja}` : ""}${d.cidade ? ` (${d.cidade})` : ""}. Acabei de preencher o formulário da Ápice.`,
  ];
  if (r.servicos) linhas.push(`Quero ajuda com: ${rotuloResposta("servicos", r.servicos)}.`);
  if (r.plataformas) linhas.push(`Estou em: ${rotuloResposta("plataformas", r.plataformas)}.`);
  if (r.faturamento) linhas.push(`Faturamento: ${rotuloResposta("faturamento", r.faturamento)}.`);
  if (r.dor) linhas.push(`Maior dor: ${rotuloResposta("dor", r.dor)}.`);
  if (r.urgencia) linhas.push(`Prazo: ${rotuloResposta("urgencia", r.urgencia)}.`);
  return linhas.join("\n");
}

// ---------------------------------------------------------------------------
// Origem do lead (UTMs e clique do anúncio)
// ---------------------------------------------------------------------------

export const CAMPOS_ORIGEM = ["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term", "fbclid", "ref"] as const;
export type Origem = Partial<Record<(typeof CAMPOS_ORIGEM)[number], string>>;

/** Lê UTMs, fbclid e ref de uma query string. Valores vazios ficam de fora e tudo é cortado em 300 caracteres. */
export function lerOrigem(busca: string | URLSearchParams): Origem {
  const p = typeof busca === "string" ? new URLSearchParams(busca) : busca;
  const o: Origem = {};
  for (const c of CAMPOS_ORIGEM) {
    const v = p.get(c)?.trim();
    if (v) o[c] = v.slice(0, 300);
  }
  return o;
}

/** De onde o lead veio, em uma palavra, para filtrar no painel. */
export function canalDaOrigem(o: Origem): string {
  const fonte = (o.utm_source ?? "").toLowerCase();
  const meio = (o.utm_medium ?? "").toLowerCase();
  if (/^(paid|cpc|ppc|ads?|pago|trafego)/.test(meio)) return "anuncio";
  if (fonte === "ig" || fonte === "instagram") return "instagram";
  if (fonte === "fb" || fonte === "facebook") return "facebook";
  if (fonte) return fonte.slice(0, 40);
  if (o.fbclid) return "meta";
  return "direto";
}

/** Cookie _fbc a partir do fbclid, no formato que a Meta pede (fb.1.<ms>.<fbclid>). */
export function fbcDoFbclid(fbclid: string | undefined, agoraMs = Date.now()): string | undefined {
  return fbclid ? `fb.1.${agoraMs}.${fbclid}` : undefined;
}
