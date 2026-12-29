import { regiaoDoEndereco } from "./regioes";
import type { Ponto } from "./rota-dia";

/**
 * Regra do dono (25/12/2026): a entrega sai em rotas semanais por região e o dia da rota
 * só é confirmado pela equipe depois do pedido. O mesmo texto vale no catálogo e no robô.
 */
export const ROTA_SEMANAL = {
  /** antes de pedir */
  antes: "Nossas entregas são por rotas semanais: cada região tem o seu dia. Escolha o dia que prefere e, depois do pedido, a equipe confirma com você o dia da rota da sua região.",
  /** depois de pedir, enquanto a equipe não confirmou */
  depois: "Entregamos por rotas semanais, uma por região. A equipe vai confirmar com você, pelo WhatsApp, o dia da rota da sua região.",
  /** região em que o cliente pede sem data (semDataNoPedido) */
  semData: "Faça seu pedido agora: juntamos os pedidos da sua região para montar a rota e entregar o mais rápido possível. A equipe avisa o dia da entrega pelo WhatsApp, com 1 dia de antecedência.",
  semDataDepois: "Seu pedido já está na próxima rota da sua região. Estamos juntando os pedidos daí para entregar o mais rápido possível, e a equipe avisa o dia pelo WhatsApp, com 1 dia de antecedência.",
} as const;

export type LugarDaRota = "angra" | "paraty" | "mangaratiba" | "muriqui" | "coroa_grande" | "paracambi";

/**
 * Regra do dono (27/12/2026): a rota só sai quando os pedidos do lugar somam esta quantidade de caixas, de 1 cliente ou de vários.
 * É só para a equipe: o cliente nunca fica sabendo do número, que também não é pedido mínimo dele. Itaguaí não tem quantidade.
 */
export const MINIMOS_DE_ROTA: Record<LugarDaRota, { nome: string; caixas: number }> = {
  angra: { nome: "Angra dos Reis", caixas: 100 },
  paraty: { nome: "Paraty", caixas: 100 },
  mangaratiba: { nome: "Mangaratiba", caixas: 50 },
  muriqui: { nome: "Muriqui", caixas: 20 },
  coroa_grande: { nome: "Coroa Grande", caixas: 15 },
  paracambi: { nome: "Paracambi e região", caixas: 50 },
};

const limpar = (t: string | null | undefined) => (t ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

/** Paracambi e as vizinhas que vão na mesma rota. Seropédica fica fora. */
function emParacambi(e: { cidade?: string | null; bairro?: string | null }): boolean {
  if (/\b(paracambi|japeri|paulo de frontin|mendes)\b/.test(limpar(e.cidade))) return true;
  // cidade em branco ou trocada ("RJ") e Paracambi escrito no bairro
  return !regiaoDoEndereco({ cidade: e.cidade }) && /\bparacambi\b/.test(limpar(e.bairro));
}

/** Lugar cuja rota depende de quantidade. Muriqui e Coroa Grande contam separados de Mangaratiba e Itaguaí. null = sem quantidade. */
export function lugarDaRota(e: { cidade?: string | null; bairro?: string | null }, ponto?: Ponto | null): LugarDaRota | null {
  if (emParacambi(e)) return "paracambi";
  const regiao = regiaoDoEndereco(e, ponto);
  const texto = `${e.bairro ?? ""} ${e.cidade ?? ""}`;
  if (regiao === "mangaratiba") return /\bmuriqui\b/i.test(texto) ? "muriqui" : "mangaratiba";
  if (regiao === "itaguai") return /\bcoroa\s+grande\b/i.test(texto) ? "coroa_grande" : null;
  return regiao === "angra" || regiao === "paraty" ? regiao : null;
}

/**
 * Regra do dono (27/12/2026): onde a rota depende de quantidade, o cliente pede sem data ("se falarmos uma data o cliente vai
 * encher o saco"). A equipe junta os pedidos, marca a rota e avisa o dia depois.
 */
export function semDataNoPedido(e: { cidade?: string | null; bairro?: string | null }): boolean {
  return lugarDaRota(e) != null;
}

type Endereco = { cidade?: string | null; bairro?: string | null };

type RotaAvisada = {
  lugar: string;
  /** último dia em que o botão funciona; é interno, o cliente não vê data */
  ate: string;
  /** nome do modelo na Meta; também marca quem já recebeu */
  modelo: string;
  corpo: string;
  vale: (e: Endereco) => boolean;
  /** quem já vem marcado para receber; os outros aparecem na lista e o dono escolhe */
  marcado: (e: Endereco) => boolean;
  /** lista também quem já comprou e não tem pedido aberto, sempre desmarcado: a equipe costuma chamar esses pelo próprio WhatsApp */
  chama_clientes: boolean;
};

/**
 * Rotas que a equipe está montando (pedidos do dono: Angra e Paraty em 27/12/2026, Paracambi e Mangaratiba em 28/12/2026). Quem envia é o dono,
 * em WhatsApp → Avisar da rota. Para uma rota nova: outra entrada, com outro nome de modelo.
 */
export const ROTAS_AVISADAS = {
  paracambi: {
    lugar: "Paracambi e região",
    ate: "2027-01-31",
    modelo: "rota_paracambi_jan27",
    corpo:
      "Oi, {{1}}! Aqui é da StarTop. Estamos montando uma rota para Paracambi e região, e você já pode deixar seu pedido para entrar nela. Vamos entregar o mais rápido possível. Quer que eu monte seu pedido?",
    vale: emParacambi,
    marcado: (e) => /\bparacambi\b/.test(limpar(`${e.bairro ?? ""} ${e.cidade ?? ""}`)),
    chama_clientes: true,
  },
  mangaratiba: {
    lugar: "Mangaratiba e região",
    ate: "2027-01-31",
    modelo: "rota_mangaratiba_jan27",
    corpo:
      "Oi, {{1}}! Aqui é da StarTop. Estamos montando uma rota para Mangaratiba e região, e você já pode deixar seu pedido para entrar nela. Vamos entregar o mais rápido possível. Quer que eu monte seu pedido?",
    vale: (e) => regiaoDoEndereco(e) === "mangaratiba",
    marcado: () => true,
    chama_clientes: true,
  },
  angra_paraty: {
    lugar: "Angra e Paraty",
    ate: "2027-01-03",
    modelo: "rota_angra_paraty_jan27",
    corpo:
      "Oi, {{1}}! Esta semana estamos montando uma rota para Angra e Paraty. Você já pode deixar seu pedido, e com 1 dia de antecedência entramos em contato para avisar da entrega. Quer que eu monte seu pedido?",
    vale: (e) => ["angra", "paraty"].includes(regiaoDoEndereco(e) ?? ""),
    marcado: () => true,
    chama_clientes: false,
  },
} satisfies Record<string, RotaAvisada>;

export type RotaAvisadaId = keyof typeof ROTAS_AVISADAS;

export function rotasAbertas(hoje: string): RotaAvisadaId[] {
  return (Object.keys(ROTAS_AVISADAS) as RotaAvisadaId[]).filter((id) => hoje <= ROTAS_AVISADAS[id].ate);
}

/**
 * Começo da linha que marca, na observação do pedido, que o cliente pediu sem data. O pedido guarda um dia provisório
 * (o banco exige), que só a equipe vê: enquanto está "novo", o cliente lê "a combinar".
 */
export const DIA_A_COMBINAR = "📅 Dia a combinar";
export const NOTA_DIA_A_COMBINAR = `${DIA_A_COMBINAR}: o cliente pediu sem data e o dia deste pedido é provisório. Combine o dia da rota com ele e ajuste a data antes de confirmar.`;

export function diaACombinar(p: { tipo: string; status: string; observacoes: string | null }): boolean {
  return p.tipo === "entrega" && p.status === "novo" && (p.observacoes ?? "").split("\n").some((l) => l.startsWith(DIA_A_COMBINAR));
}
