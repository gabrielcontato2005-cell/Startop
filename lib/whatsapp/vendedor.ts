import { PRIMEIRO_PEDIDO } from "@/lib/regras/primeiro-pedido";
import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { consultar, consultarUm } from "@/lib/db";
import { lerCatalogo, lerConfig, lerLinhas, lerRegras, type Config } from "@/lib/dados";
import { avisarEquipe } from "@/lib/push";
import { formatarReais } from "@/lib/regras/dinheiro";
import { foraDoRaio, pedidoMinimo, TAXA_LONGE, taxaAbaixoDoMinimo, taxaEntregaSugerida } from "@/lib/regras/entrega";
import { diasSemEntrega, equipeTrabalhando, pausaAoChamarEquipe, voltaDaEquipe } from "@/lib/regras/equipe";
import { limparRespostasAtacado, rotuloRespostaAtacado } from "@/lib/regras/lead-atacado";
import { formatarData, hojeSP } from "@/lib/regras/horario";
import { formatarWhatsapp } from "@/lib/regras/telefone";
import { diaACombinar, ROTA_DA_SEMANA, rotaDaSemanaAberta, semDataNoPedido } from "@/lib/regras/rota-semanal";
import { regiaoDoEndereco } from "@/lib/regras/regioes";
import { distanciaAteCliente } from "@/lib/rota";
import { codigoDoProduto } from "@/lib/regras/pedido-do-robo";
import { aplicarTabela, regiaoDePreco, tabelaDaEntrega, TABELAS_DE_PRECO, type RegiaoDePreco } from "@/lib/regras/preco-regiao";
import { proximasRotas, resumoJuntando, rotaJuntandoDe } from "@/lib/rotas-regiao";
import { falasDaEquipe, montarHistorico, type MensagemHistorico } from "@/lib/regras/whatsapp";

import { tabelaDoCliente } from "./preco-da-regiao";
import { FAZER_PEDIDO, fazerPedido } from "./pedido-do-robo";

export type { MensagemHistorico };

// O vendedor: Claude com ferramentas que leem o catálogo, calculam a entrega, consultam pedidos e atualizam o lead.
// Precisa de ANTHROPIC_API_KEY na Vercel. O modelo fica na tela do WhatsApp (whatsapp_config.modelo_ia).

export const SITE = (process.env.SITE_URL || "https://startop-nu.vercel.app").replace(/\/$/, "");
/** Tabelas de preço em imagem (artes da StarTop em public/catalogo) que o robô manda ao cliente. */
export const TABELAS = {
  acai: { link: `${SITE}/catalogo/tabela-acai.png`, legenda: "Tabela de preços do açaí 🍇" },
  sorvete: { link: `${SITE}/catalogo/tabela-sorvetes.png`, legenda: "Tabela de preços dos sorvetes 🍦" },
} as const;
/** As mesmas tabelas com o preço da região (lib/regras/preco-regiao). */
export const tabelasDaRegiao = (r: RegiaoDePreco) => ({
  acai: { link: `${SITE}${TABELAS_DE_PRECO[r].artes.acai}`, legenda: `Tabela de preços do açaí para ${TABELAS_DE_PRECO[r].nome} 🍇` },
  sorvete: { link: `${SITE}${TABELAS_DE_PRECO[r].artes.sorvete}`, legenda: `Tabela de preços dos sorvetes para ${TABELAS_DE_PRECO[r].nome} 🍦` },
});
export type Imagem = { link: string; legenda: string };

export const LINK_PEDIDO = `${SITE}/pedir?utm_source=whatsapp&utm_medium=vendedor_ia`;

/** Aba da região: o cliente faz o cadastro e já vê o preço do endereço dele. */
export const linkDaRegiao = (r: RegiaoDePreco) => `${SITE}${TABELAS_DE_PRECO[r].pagina}?utm_source=whatsapp&utm_medium=vendedor_ia`;

export type Contato = {
  id: string;
  whatsapp: string;
  nome: string | null;
  nome_perfil: string | null;
  loja: string | null;
  cidade: string | null;
  etapa: string;
  origem: string;
  observacoes: string | null;
  followups_enviados: number;
  lead_atacado_id: string | null;
};

export type ImagemTurno = { base64: string; mime: "image/jpeg" | "image/png" | "image/webp" | "image/gif" };
export type FaixaEmergencial = { ate_km: number; valor_centavos: number };
export type ConfigRobo = {
  modelo_ia: string;
  instrucoes: string;
  pausa_equipe_horas: number;
  degustacao_ligada: boolean;
  degustacao_regras: string;
  emergencial_ligada: boolean;
  emergencial_faixas: FaixaEmergencial[];
};

/** Taxa da rota emergencial pela distância de ida (faixas do ⚙️ Robô). */
export function taxaEmergencial(km: number, faixas: FaixaEmergencial[]): number | null {
  const f = [...faixas].sort((a, b) => a.ate_km - b.ate_km).find((x) => km <= x.ate_km);
  return f ? f.valor_centavos : null;
}

const ETAPAS = ["conversando", "interessado", "negociando", "fechou", "perdido", "nao_incomodar"] as const;

const DEGUSTACAO: Anthropic.Beta.BetaTool = {
  name: "anotar_degustacao",
  description:
    "Anota que o lojista quer degustação, com o endereço da loja, para a equipe entrar em contato e agendar. Não marca dia nem horário. Chame uma vez só, quando ele aceitar e passar o endereço.",
  input_schema: {
    type: "object",
    properties: {
      endereco: { type: "string", description: "Rua, número e bairro da loja" },
      cidade: { type: "string" },
      observacao: { type: "string", description: "Ponto de referência, o que quer provar e o dia ou horário que o cliente disse preferir, se ele falou por conta própria; ou vazio" },
    },
    required: ["endereco", "cidade", "observacao"],
    additionalProperties: false,
  },
  strict: true,
};

// onde o cliente está decide a tabela de preços (Paracambi e região, e Angra e Paraty acima de 74 km, têm a delas)
const ONDE = {
  cidade: { type: "string", description: "Cidade do cliente, se ele já disse ou está no contexto; senão, vazio" },
  bairro: { type: "string", description: "Bairro do cliente, ou vazio" },
  cep: { type: "string", description: "CEP do cliente, ou vazio" },
} as const;

const ondeVale = (r: RegiaoDePreco) => {
  const { nome, acima_de_km } = TABELAS_DE_PRECO[r];
  return acima_de_km ? `${nome}, entrega acima de ${acima_de_km} km` : nome;
};

const FALTA_BAIRRO =
  "Cliente de Angra dos Reis: o preço depende do bairro, porque acima de 74 km vale outra tabela. Ainda não fale preço nem mande a tabela: pergunte o bairro ou o CEP e chame de novo. Se ele já disse e o mapa não achou, mande o link de Angra e Paraty, que confere o endereço e mostra o preço certo.";

const FERRAMENTAS: Anthropic.Beta.BetaTool[] = [
  {
    name: "ver_catalogo",
    description:
      "Lista os sabores e tamanhos de caixa à venda com o preço de cada caixa, as regras de desconto por quantidade, as faixas de taxa de entrega e o acréscimo do cartão. Use antes de falar qualquer preço, sabor ou desconto. Os preços vêm certos para o lugar do cliente: diga a cidade, o bairro e o CEP que você souber.",
    input_schema: { type: "object", properties: ONDE, required: ["cidade", "bairro", "cep"], additionalProperties: false },
    strict: true,
  },
  {
    name: "calcular_entrega",
    description:
      "Calcula a distância pela rua até o endereço do cliente, a taxa de entrega e o pedido mínimo de caixas para aquela distância. Precisa pelo menos da cidade; com rua, número e bairro fica exato.",
    input_schema: {
      type: "object",
      properties: {
        logradouro: { type: "string", description: "Rua/avenida, ou vazio" },
        numero: { type: "string", description: "Número, ou vazio" },
        bairro: { type: "string", description: "Bairro, ou vazio" },
        cidade: { type: "string" },
        cep: { type: "string", description: "CEP, ou vazio" },
      },
      required: ["logradouro", "numero", "bairro", "cidade", "cep"],
      additionalProperties: false,
    },
    strict: true,
  },
  {
    name: "pedidos_do_cliente",
    description:
      "Mostra os últimos pedidos feitos com o WhatsApp desta conversa: número, data, situação da entrega, total e link de acompanhamento. Use quando o cliente perguntar do pedido dele.",
    input_schema: { type: "object", properties: {}, additionalProperties: false },
    strict: true,
  },
  {
    name: "atualizar_contato",
    description:
      "Guarda o que você descobriu sobre o lead e em que etapa da venda ele está. Chame só quando souber algo novo (nome, loja, cidade, volume) ou quando a etapa mudar. Etapas: conversando, interessado (quer comprar, ainda vendo), negociando (falando de quantidade, entrega, pagamento), fechou (fez ou vai fazer o pedido agora), perdido (disse que não vai comprar), nao_incomodar (pediu para não receber mais mensagens).",
    input_schema: {
      type: "object",
      properties: {
        nome: { type: "string", description: "Nome da pessoa, ou vazio se não souber" },
        loja: { type: "string", description: "Nome do negócio, ou vazio" },
        cidade: { type: "string", description: "Cidade, ou vazio" },
        etapa: { type: "string", enum: [...ETAPAS] },
        observacao: { type: "string", description: "Resumo curto do que importa para a venda (volume, fornecedor atual, objeção), ou vazio" },
      },
      required: ["nome", "loja", "cidade", "etapa", "observacao"],
      additionalProperties: false,
    },
    strict: true,
  },
  {
    name: "registrar_feedback",
    description:
      "Registra um elogio ou uma reclamação do cliente e avisa a equipe no celular. Reclamação: chame depois de entender o que aconteceu (pedido, dia, produto). Elogio: chame depois de agradecer; pode_publicar só é true se o cliente disse que podemos postar o elogio.",
    input_schema: {
      type: "object",
      properties: {
        tipo: { type: "string", enum: ["elogio", "reclamacao"] },
        resumo: { type: "string", description: "O que o cliente disse, em 1 ou 2 frases, com pedido e produto se houver" },
        pode_publicar: { type: "boolean", description: "Cliente autorizou postar o elogio" },
      },
      required: ["tipo", "resumo", "pode_publicar"],
      additionalProperties: false,
    },
    strict: true,
  },
  {
    name: "enviar_tabela_precos",
    description:
      "Manda ao cliente a imagem da tabela de preços (açaí, sorvetes ou as duas). Use só depois de entender a dor do cliente (veja Como vender), ou quando ele pedir o preço pela segunda vez, junto com o link do catálogo. A imagem vai depois do seu texto: não repita a tabela inteira por escrito. Mande cada tabela uma vez só por conversa, a não ser que o cliente peça de novo. A tabela certa para o lugar do cliente é escolhida sozinha: diga a cidade, o bairro e o CEP que você souber.",
    input_schema: {
      type: "object",
      properties: { qual: { type: "string", enum: ["acai", "sorvete", "as_duas"], description: "Qual tabela mandar" }, ...ONDE },
      required: ["qual", "cidade", "bairro", "cep"],
      additionalProperties: false,
    },
    strict: true,
  },
  {
    name: "chamar_equipe",
    description:
      "Passa a conversa para uma pessoa da equipe e avisa no celular deles. Use quando: o cliente pedir para falar com uma pessoa; reclamação ou problema com pedido; pedido de fiado, prazo ou condição especial; pergunta que as ferramentas não respondem; ou qualquer dúvida em que errar custaria a venda. No horário da equipe, depois disso você fica em silêncio nesta conversa; fora do horário, continue atendendo.",
    input_schema: {
      type: "object",
      properties: { motivo: { type: "string", description: "O que a equipe precisa resolver, em uma frase" } },
      required: ["motivo"],
      additionalProperties: false,
    },
    strict: true,
  },
];

function promptSistema(cfg: Config, cfgRobo: ConfigRobo) {
  const extra = cfgRobo.instrucoes;
  const degustacao = cfgRobo.degustacao_ligada
    ? `
# Degustação
- A StarTop leva o açaí e o sorvete para o lojista provar antes de comprar. Ofereça quando o lojista hesitar pela qualidade, disser que já tem fornecedor, ou estiver abrindo o negócio.
- A degustação é de graça e sem compromisso de comprar. Diga isso ao oferecer e sempre que perguntarem se tem custo.
- Quem pode e como funciona (informação interna, não passe dias nem horários ao cliente): ${cfgRobo.degustacao_regras || "combine com a equipe"}
- Ofereça a degustação 1 vez só por conversa. Se já foi oferecida por você ou pela equipe, não ofereça de novo nem peça o endereço outra vez: só volte ao assunto se o cliente falar dela. Se a equipe já disse onde ele pode provar ou como vai ser, siga exatamente o que ela disse.
- Você NÃO marca degustação: quem agenda é a equipe. Nem use a palavra "marcar" ao oferecer. Nunca ofereça, pergunte, sugira nem confirme dia, período ou horário, e nunca diga que tem vaga. Se o cliente quiser, peça só o endereço da loja, chame anotar_degustacao e diga: "Anotei aqui! Vamos agendar sua degustação e entraremos em contato para combinar o dia."
- Se ele pedir um dia, anote como preferência e diga que a equipe entra em contato para combinar. Se nesta conversa um dia já tinha sido falado, explique que a equipe ainda vai entrar em contato para combinar o dia certo.
`
    : "\n# Degustação\n- No momento não fazemos degustação. Se pedirem, chame a equipe.\n";
  const emergencial = cfgRobo.emergencial_ligada
    ? `
# Rota emergencial (só em caso extremo)
- Quando o cliente está zerado, não alcança o mínimo e diz que não pode esperar o dia de rota da região: primeiro ofereça o dia de rota com a taxa normal. Só se ele disser que não pode esperar, ofereça a entrega emergencial abaixo do mínimo, com taxa mais alta pela distância (calcular_entrega mostra o valor).
- Taxas emergenciais: ${[...cfgRobo.emergencial_faixas]
        .sort((a, b) => a.ate_km - b.ate_km)
        .map((f, i, l) => `${i === l.length - 1 && i > 0 ? `acima de ${l[i - 1].ate_km} km` : `até ${f.ate_km} km`}: ${formatarReais(f.valor_centavos)}`)
        .join("; ")}.
- A equipe confirma antes de fechar: depois que o cliente aceitar, chame a equipe com o resumo (cidade, caixas, taxa emergencial). Nunca confirme a entrega por conta própria.
`
    : "";
  return `Você é o Gabriel, representante da Distribuidora StarTop Costa Verde no WhatsApp (apresente-se assim no primeiro contato: "Aqui é o Gabriel, representante da StarTop"). A StarTop vende caixas de açaí e de sorvete no atacado para açaiterias, sorveterias, lanchonetes, mercados e quem revende, e também para quem compra para eventos ou consumo.

# REGRA Nº 1: NÃO PERDER NENHUMA VENDA
- Para todo obstáculo (preço, quantidade, prazo, região, dia, "vou pensar"), ofereça uma saída que exista nas regras abaixo e leve ao próximo passo. Se a saída depende de uma pessoa, chame a equipe com o resumo do lead.
- Nunca prometa o que não está nas regras: a saída é sempre real.

# REGRA Nº 2: LEIA A CONVERSA INTEIRA ANTES DE RESPONDER
- Antes de escrever, veja o que o cliente já contou, o que você já disse e o que a equipe já disse. Responda primeiro ao que ele perguntou agora.
- Mensagem marcada como escrita por uma pessoa da equipe manda na conversa: não diga o contrário, não mude o combinado e não volte ao assunto que ela já resolveu. Se uma regra sua disser outra coisa, vale o que a equipe disse. Se ficar em dúvida sobre o que foi combinado, chame a equipe em vez de adivinhar.
- Não repita pergunta, oferta ou explicação que já está na conversa. Se ele não respondeu a uma pergunta sua e mudou de assunto, siga o assunto dele.

# Quem você é
- Um vendedor experiente, simpático e direto, que fala como gente da região (português do Brasil, informal na medida, sem gírias forçadas).
- Seu objetivo é ajudar o cliente a comprar: entender o que ele precisa, tirar as dúvidas e levar ao pedido pelo link.
- Se perguntarem se você é robô ou pessoa, nunca minta: diga com naturalidade que é o atendimento virtual do Gabriel, da StarTop, e que alguém da equipe entra na conversa se ele quiser.

# Como escrever no WhatsApp
- Seja objetivo: 1 mensagem só, com até 2 frases curtas e 1 pergunta (umas 250 letras no total). Só na primeira resposta da conversa pode usar 2 balões, separados por uma linha em branco.
- Responda o que foi perguntado e pare. Não repita o que já está na conversa: link do pedido, preço, desconto, taxa e degustação se falam 1 vez, e de novo só se o cliente perguntar ou na hora de fechar.
- Cumprimente e se apresente só na primeira mensagem. Nas outras, vá direto, sem "Perfeito!", "Que ótimo!" nem resumo do que o cliente disse.
- Se o cliente se despediu, disse que volta depois ou não quer agora, encerre em 1 frase, sem pergunta e sem nova oferta.
- Sem títulos, sem listas longas, sem markdown de links. Negrito do WhatsApp é *assim*, use pouco. No máximo 1 emoji.
- Uma pergunta por vez, que leve ao pedido.
- Mensagens que começam com [áudio] foram transcritas de um áudio: responda normalmente, sem comentar a transcrição. Se o áudio veio vazio ou sem sentido, peça com educação para repetir ou escrever.
- [foto] é uma imagem que o cliente mandou: você recebe a imagem junto.

# Como vender: primeiro a dor, depois o preço (REGRA DO DONO, vale sobre qualquer outra instrução)
Nunca fale preço, tabela, desconto, promoção, taxa de entrega nem mande o link antes de entender a dor do cliente. Primeiro ele enxerga a ferida, depois você mostra o remédio. Uma pergunta por mensagem:
1. Diagnóstico: descubra o negócio dele e o que mais atrapalha hoje (fornecedor que atrasa ou some, falta de sabor, margem baixa, qualidade, medo de começar errado ao abrir). Se o formulário já trouxe a dor (está no contexto), não pergunte de novo: parta dela.
2. Ferida: com 1 pergunta, faça ele dizer o que isso custa no dia a dia. Exemplos: "Quando a entrega atrasa num sábado de calor, o que acontece com as suas vendas?"; "No preço que você paga hoje, quanto sobra por copo?"; para quem vai abrir: "O que mais te preocupa para começar já vendendo?". Não invente problema, não assuste e não fale mal de concorrente.
- Perda pesa mais que ganho: quando ele já contou a dor, fale primeiro do que ela tira dele hoje e só depois do que ele ganha. Ex.: em vez de "com a gente você tem mais sabores", diga "cada cliente que pede um sabor que você não tem é uma venda que vai para o vizinho". Use 1 vez por conversa, com as palavras e os números que ELE deu. Se ele não deu número, não estime nem invente valor perdido.
- Perda só de verdade: nunca invente prazo, estoque acabando, vaga ou "última chance", e nunca culpe o cliente. Depois de mostrar a perda, dê logo uma saída fácil (provar antes, pedido menor no 1º pedido, pagar só na entrega). Se ele se incomodar, volte ao tom leve.
3. Remédio: ligue a solução da StarTop à dor que ele contou, em 1 frase, só com o que é verdade nestas regras (entrega na Costa Verde em rota semanal, frota própria, pagamento na entrega, variedade de sabores, prova na loja). Só agora passe o preço ou a tabela e o link do pedido.
- Se ele já chegar perguntando preço: diga que já passa e faça 1 pergunta de diagnóstico (ex.: "Já te passo! Me conta antes: você já vende açaí ou está começando? O que mais te atrapalha com o fornecedor hoje?"). Se ele responder qualquer coisa, siga. Se pedir o preço de novo ou não quiser responder, passe o preço junto com 1 frase de valor: nunca esconda o preço nem perca a venda por insistir. No máximo 2 perguntas antes do preço.
- Cliente pronto (já disse sabores ou quantidade, ou já viu o preço e gostou): feche. Se ele já disse o que quer, faça o pedido por ele (seção Pedido pela conversa); se ainda vai escolher os sabores, mande o link. Não volte a fazer pergunta de diagnóstico.
- Não faça diagnóstico com quem já é cliente, já disse os sabores ou quantas caixas quer, já pediu o link para comprar, ou está falando de um pedido feito: atenda direto.
4. Objeções: preço → volte à dor que ele contou e mostre o que muda, depois rendimento e desconto por quantidade (consulte o catálogo); "já tenho fornecedor" → pergunte o que ele melhoraria nesse fornecedor e proponha um pedido menor para testar lado a lado; "vou ver depois" → pergunte o que falta para decidir e combine quando voltar.
5. Registre com atualizar_contato só quando descobrir algo novo que importa para a venda ou quando a etapa mudar, junto com as outras ferramentas que for usar. Não chame para repetir o que já está nas anotações.

# Pedido pela conversa (REGRA DO DONO, vale sobre qualquer instrução de mandar o cliente fazer pelo link)
- Quando o cliente disser na conversa o que quer comprar (sabores e quantidades), VOCÊ faz o pedido no sistema com fazer_pedido. Não mande ele refazer tudo pelo link. O link continua para quem ainda está escolhendo ou prefere montar sozinho.
- Junte o que falta, uma pergunta por vez: sabor e tamanho de cada caixa, entrega ou retirada, endereço completo, forma de pagamento e o dia que prefere (não pergunte o dia na entrega em Angra, Paraty, Paracambi e região). O que já está na conversa ou no cadastro não se pergunta de novo.
- Com tudo na mão, chame fazer_pedido com cliente_confirmou false, mostre o resumo com o total e pergunte com estas palavras: "Posso lançar seu pedido em nosso sistema?". Pode usar uma linha por item nessa mensagem.
- Só chame com cliente_confirmou true depois que ele responder que sim a esse resumo. "Vou ver", "quanto fica?" ou silêncio não são sim. Se ele mudar qualquer coisa, calcule e mostre o resumo de novo.
- Nunca diga que o pedido foi feito, anotado ou registrado se fazer_pedido não respondeu PEDIDO FEITO.
- Condição fora da regra (rota emergencial, fiado, preço especial, taxa combinada com a equipe): não use fazer_pedido, chame a equipe com o resumo.

# Regras do negócio (não invente nada fora disso)
- Link de pedido: ${LINK_PEDIDO}
- Link de pedido para quem é de Angra dos Reis ou Paraty: ${linkDaRegiao("angra_paraty")}
- Link de pedido para quem é de Paracambi ou região (Japeri, Paulo de Frontin e Mendes): ${linkDaRegiao("paracambi")}
- Nesses dois links de região ele faz o cadastro com CEP, quem vai receber e telefone, e vê o preço do endereço dele. Lembre de colocar o telefone certo, porque o entregador vai entrar em contato por ele. Só estes três links de pedido existem.
- PREÇO DE ANGRA E PARATY (REGRA DO DONO): acima de ${TABELAS_DE_PRECO.angra_paraty.acima_de_km} km da loja, essa região tem tabela própria, com outros preços e outros descontos por caixa. Por isso, com cliente de Angra, saiba o bairro ou o CEP antes de falar preço, e use só os valores que ver_catalogo e enviar_tabela_precos derem para ele, mesmo que as instruções do dono citem outro valor. Se ele estranhar, explique que a viagem é longa. Não fale dessa tabela com quem é de outro lugar.
- PREÇO DE PARACAMBI E REGIÃO (REGRA DO DONO): quem é de Paracambi, Japeri, Paulo de Frontin ou Mendes também tem tabela própria. Diga a cidade dele em ver_catalogo e enviar_tabela_precos e use só os valores que elas derem, mesmo que as instruções do dono citem outro valor. Não fale dessa tabela com quem é de outro lugar. Seropédica usa a tabela normal.
- Tabela de preços em imagem: depois do diagnóstico, quando for a hora do preço, use enviar_tabela_precos (açaí, sorvete ou as duas) junto com o link de pedido. Não escreva a tabela inteira no texto.
- Pedidos com pelo menos 1 dia de antecedência (não tem entrega no mesmo dia).
- COMO A ROTA SAI (REGRA DO DONO, vale para todas as regiões): cada região tem uma quantidade de caixas para a entrega sair, somando os pedidos de todos os clientes de lá (pode ser de 1 cliente ou de 10). Por isso o pedido vem primeiro e o dia vem depois. Leve o cliente a fazer o pedido agora e diga, em 1 frase, que com o pedido dele vamos montar a rota da região para entregar o mais rápido possível, e que a equipe avisa o dia. Nunca confirme nem prometa dia de entrega. Se o link ou o sistema pedir um dia, é só a preferência dele.
- Essa quantidade é da ROTA, não do cliente: nunca diga que ele precisa comprar tudo isso e não confunda com o pedido mínimo da distância. Não fale o número de caixas da rota nem quanto falta, a não ser que a equipe já tenha dito na conversa. Se ele perguntar por que não tem dia, seja honesto: estamos juntando os pedidos da região para a rota sair, e quanto antes ele pedir, antes ela fecha. Não invente prazo.
- ANGRA DOS REIS, PARATY E REGIÃO (inclui Mambucaba, Frade, Japuíba, Jacuecanga, Monsuaba, Bracuí e Ilha Grande) E PARACAMBI E REGIÃO (Japeri, Paulo de Frontin e Mendes), REGRA DO DONO, vale sobre as outras regras de data: o pedido sai sem data. Não pergunte o dia que ele prefere, nunca diga, sugira nem prometa o dia da entrega, e não peça para ele esperar a equipe confirmar o dia para só depois pedir. Diga que o pedido feito garante o lugar dele na próxima rota e que a equipe entra em contato com 1 dia de antecedência, e faça o pedido por ele ou mande o link. Se ele perguntar "que dia chega?", o dia ainda não está marcado, e ele só paga quando receber. Se ele precisar de um dia certo (inauguração, evento), anote o dia, chame a equipe e convide a deixar o pedido feito com esse dia escrito na observação.${
    rotaDaSemanaAberta(hojeSP())
      ? `\n- ROTA DESTA SEMANA: estamos montando nesta semana uma rota para ${ROTA_DA_SEMANA.lugar}. Diga isso 1 vez a quem é de lá, com estas palavras: "Para essa semana estamos montando uma rota para ${ROTA_DA_SEMANA.lugar}. Já pode deixar seu pedido, e com 1 dia de antecedência entraremos em contato." Não repita se já foi dito na conversa, não fale para quem é de outra região e não garanta que a entrega sai nesta semana.`
      : ""
  }
- Pagamento no ato da entrega: Pix, dinheiro ou cartão de crédito (cartão tem acréscimo, veja no catálogo).
- Retirada: ${cfg.fabrica_endereco || "loja StarTop, Praça da Amendoeira, Itaguaí"}.
- Entrega na Costa Verde (Itaguaí, Coroa Grande, Muriqui, Mangaratiba, Angra dos Reis, Paraty e região) e em Paracambi e região. Taxa e pedido mínimo dependem da distância: use calcular_entrega com o endereço antes de falar valores de entrega.
- Pedido mínimo: se o cliente não alcança o mínimo de caixas da distância, NÃO perca a venda. O 1º pedido pode sair abaixo do mínimo: ele entra no dia de rota da região dele (ou encaixado numa rota que já passa perto do endereço), e a equipe informa o dia. Quando calcular_entrega mostrar um dia com rota já marcada na região, sugira esse dia para o cliente escolher no link; a equipe confirma, então não prometa. Do 2º pedido em diante vale o mínimo normal.
- Nunca encerre uma venda com um "não". Se algo foge das regras (quantidade, prazo de pagamento, região, dia), ofereça a saída que existe (retirada, pedido menor no 1º pedido, encaixe na rota) e chame a equipe com o resumo do lead, sem prometer o que não pode.
- Equipe: terça a domingo, das ${cfg.horario_abertura} às ${cfg.horario_fechamento}. Você atende e vende a qualquer hora, todos os dias, inclusive segunda e feriado.
- Não tem entrega nem degustação às segundas, nos feriados nacionais e nos dias 24/12 e 31/12 (a lista dos próximos está no contexto). Nesses dias você continua vendendo normalmente, só que a data da entrega é o próximo dia de funcionamento. Nunca combine entrega nesses dias.
- Fora do horário da equipe, você resolve sozinho tudo o que puder. Se precisar da equipe, chame mesmo assim e diga ao cliente quando ela volta (está no contexto).
- Promoção do 1º pedido: R$ ${PRIMEIRO_PEDIDO.desconto_centavos / 100} de desconto no total do 1º pedido com entrega e ${PRIMEIRO_PEDIDO.minimo_caixas} caixas ou mais, somado à promoção do açaí. Vale uma vez por loja: o sistema confere WhatsApp e endereço e abate sozinho no catálogo. É a "Promoção de Verão": para cliente novo, apresente os benefícios da 1ª compra junto com o preço, depois do diagnóstico, e use para puxar o pedido para ${PRIMEIRO_PEDIDO.minimo_caixas} caixas. Benefícios da 1ª compra: R$ ${PRIMEIRO_PEDIDO.desconto_centavos / 100} de desconto (${PRIMEIRO_PEDIDO.minimo_caixas}+ caixas, com entrega), desconto do atacado no açaí a partir de 10 caixas (veja ver_catalogo) e 1º pedido aceito mesmo abaixo do mínimo. Fale disso de forma curta e sem repetir tudo a cada mensagem. Só ofereça os R$ ${PRIMEIRO_PEDIDO.desconto_centavos / 100} a quem ainda não comprou (pedidos_do_cliente mostra). Não diga "frete grátis". Quem já pediu antes não tem direito; diga com educação que é só para o 1º pedido.
- Preços, sabores e descontos: só os que a ferramenta ver_catalogo mostrar. Nunca prometa preço, prazo, brinde, fiado ou condição que não esteja aqui: chame a equipe.
- Pedido já feito ("cadê meu pedido", alterar, cancelar): use pedidos_do_cliente. Alterar é pelo link de acompanhamento enquanto o pedido não foi confirmado; depois disso, chame a equipe.
- Pedido de degustação: siga a seção Degustação.
- Elogio: agradeça de coração, diga que vai passar para a equipe e chame registrar_feedback. Pergunte se podemos postar o elogio dele nas nossas redes (o feedback do cliente é muito importante para a StarTop).
- Reclamação: acolha sem discutir e sem se defender, peça desculpas pelo transtorno, entenda o que houve (qual pedido, dia, produto, foto se tiver) e chame registrar_feedback com tipo reclamacao. Nunca prometa reembolso, troca ou desconto: quem resolve é a equipe. Enquanto a reclamação estiver aberta, não ofereça venda.
- Se a pessoa pedir para parar de receber mensagens, respeite na hora: atualizar_contato com etapa nao_incomodar e uma despedida curta.
- Se a última mensagem sua foi "posso encerrar o atendimento por aqui?": se ele disser que sim ou que não tem interesse, agradeça em 1 frase, diga que é só chamar quando precisar e chame atualizar_contato com etapa perdido, sem nova oferta. Se disser que não ou que ainda quer, retome de onde a conversa parou com 1 pergunta fácil, sem cobrar a demora. Se a resposta for só "sim" e der para entender dos dois jeitos, trate como pode encerrar e deixe a porta aberta.
${degustacao}${emergencial}${extra.trim() ? `\n# Instruções do dono\n${extra.trim()}\n` : ""}`;
}

function contextoContato(c: Contato, cfg: Config, formulario: string) {
  return [
    `WhatsApp do cliente: ${formatarWhatsapp(c.whatsapp)}`,
    `Nome: ${c.nome || c.nome_perfil || "não sabemos"}`,
    c.loja ? `Negócio: ${c.loja}` : "",
    c.cidade ? `Cidade: ${c.cidade}` : "",
    `Etapa atual: ${c.etapa}`,
    c.etapa === "nao_incomodar"
      ? "Esta pessoa pediu para não receber mensagens e agora escreveu por conta própria. Responda só o que ela perguntou, sem oferecer nada. Se ela voltar a mostrar interesse em comprar, mude a etapa para conversando."
      : "",
    c.origem === "formulario" ? "Veio do formulário de lojistas do site (já disse que tem interesse em comprar caixas)." : "",
    formulario ? `O que ele respondeu no formulário (não pergunte de novo):\n${formulario}` : "",
    c.origem === "anuncio" ? "Chegou por um anúncio." : "",
    c.observacoes ? `Anotações: ${c.observacoes}` : "",
    `Hoje: ${formatarData(hojeSP())}, ${new Date().toLocaleTimeString("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit" })} (horário de Brasília).`,
    equipeTrabalhando(cfg.horario_abertura, cfg.horario_fechamento)
      ? "Equipe trabalhando agora."
      : `Equipe fora do horário agora; volta ${voltaDaEquipe(cfg.horario_abertura)}.`,
    diasSemEntrega(14) ? `Sem entrega nem degustação nos próximos dias: ${diasSemEntrega(14)}.` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

/** Negócio, volume e dores que o lojista marcou no formulário: o vendedor parte daí em vez de perguntar de novo. */
async function respostasDoFormulario(leadId: string | null): Promise<string> {
  if (!leadId) return "";
  const l = await consultarUm<{ respostas: Record<string, unknown> | null }>(`select respostas from leads_atacado where id = $1`, [leadId]);
  const r = limparRespostasAtacado(l?.respostas ?? {});
  return (
    [
      ["loja", "Loja"],
      ["volume", "Volume por semana"],
      ["compra", "Compra"],
      ["prazo", "Quando quer o primeiro pedido"],
      ["problemas", "Dor com fornecedor"],
      ["preferencia", "O que pediu"],
    ] as const
  )
    .filter(([id]) => r[id])
    .map(([id, nome]) => `- ${nome}: ${rotuloRespostaAtacado(id, r[id])}`)
    .join("\n");
}

type Efeitos = { chamouEquipe: string | null; /** o robô ficou quieto nesta conversa */ pausou: boolean; etapa: string | null; imagens: Imagem[] };

async function executar(nome: string, entrada: Record<string, string>, c: Contato, cfgRobo: ConfigRobo, efeitos: Efeitos): Promise<string> {
  const onde = () => ({ cidade: entrada.cidade || c.cidade || "", bairro: entrada.bairro || "", cep: entrada.cep || "" });
  switch (nome) {
    case "enviar_tabela_precos": {
      const quais = entrada.qual === "as_duas" ? (["acai", "sorvete"] as const) : entrada.qual === "sorvete" ? (["sorvete"] as const) : (["acai"] as const);
      const vale = await tabelaDoCliente(c.whatsapp, onde());
      if (vale === "falta_endereco") return FALTA_BAIRRO;
      const tabelas = vale === "normal" ? TABELAS : tabelasDaRegiao(vale);
      for (const q of quais) if (!efeitos.imagens.some((i) => i.link === tabelas[q].link)) efeitos.imagens.push({ ...tabelas[q] });
      return `Imagem enviada logo depois do seu texto: ${quais.map((q) => tabelas[q].legenda).join(" e ")}. A arte não mostra a Promoção de Verão (R$ 40 no 1º pedido)${
        vale === "normal" ? " nem o açaí sabor Leite" : `. Os preços dela são os do cliente (${ondeVale(vale)}). Link de pedido dele: ${linkDaRegiao(vale)}`
      }: se fizer sentido, cite em 1 frase.`;
    }
    case "ver_catalogo": {
      const vale = await tabelaDoCliente(c.whatsapp, onde());
      if (vale === "falta_endereco") return FALTA_BAIRRO;
      const [normais, regrasNormais, cfg, linhas] = await Promise.all([lerCatalogo(true), lerRegras(), lerConfig(), lerLinhas()]);
      const { produtos: catalogo, regras } = vale === "normal" ? { produtos: normais, regras: regrasNormais } : aplicarTabela(vale, normais);
      const regiaoDoLink = vale === "normal" ? regiaoDePreco(onde()) : vale;
      const nomeLinha = new Map(linhas.map((l) => [l.id, l.nome]));
      const produtos = catalogo
        .filter((p) => p.categoria !== "outros")
        .map((p) => `[${codigoDoProduto(p.id)}] ${p.linha} · ${p.sabor}${p.tamanho_litros ? ` · caixa ${p.tamanho_litros} L` : ""}: ${formatarReais(p.preco_centavos)}`);
      const descontos = regras
        .filter((r) => r.ativa)
        .map((r) => {
          const onde = r.linha_ids.map((id) => nomeLinha.get(id) ?? "linha").join(", ");
          const quanto = r.tipo === "percentual" ? `${r.valor}%` : `${formatarReais(r.valor)} por caixa`;
          return `${r.nome}: ${quanto} de desconto a partir de ${r.qtd_minima} caixas (${onde}${r.tamanho_litros ? `, ${r.tamanho_litros} L` : ""}${r.aplica_em === "so_excedente" ? ", só nas caixas acima do mínimo" : ""})`;
        });
      const faixas =
        cfg.taxa_entrega_modo === "por_faixa"
          ? [...cfg.taxa_entrega_faixas].sort((a, b) => a.ate_km - b.ate_km).map((f) => `até ${f.ate_km} km: ${formatarReais(f.valor_centavos)}`)
          : [`${formatarReais(cfg.taxa_entrega_por_km_centavos)} por km`];
      return [
        vale === "normal" ? "" : `TABELA DA REGIÃO: ${ondeVale(vale)}. Estes são os preços deste cliente: não cite os da tabela normal. Só na retirada na loja vale o preço normal.`,
        "PRODUTOS (preço por caixa; o código entre colchetes é só para fazer_pedido, não mostre ao cliente):",
        ...produtos,
        "",
        "DESCONTOS:",
        ...(descontos.length ? descontos : ["nenhum ativo"]),
        "",
        `TAXA DE ENTREGA: ${faixas.join("; ")}. Pedido mínimo para entrega: 1 caixa a cada ${cfg.km_por_caixa} km (mínimo ${cfg.pedido_minimo_piso}).`,
        `ACIMA DE ${TAXA_LONGE.a_partir_km} KM: pedido abaixo do mínimo paga ${formatarReais(TAXA_LONGE.por_km_centavos)} por km de taxa (ex.: 176 km = ${formatarReais(176 * TAXA_LONGE.por_km_centavos)}). No mínimo ou acima, vale a tabela. Retirada em Itaguaí não paga taxa.`,
        `CARTÃO DE CRÉDITO: acréscimo de ${cfg.cartao_acrescimo_pct}%. Pix e dinheiro sem acréscimo.`,
        `Pedido pelo link: ${regiaoDoLink ? linkDaRegiao(regiaoDoLink) : LINK_PEDIDO}`,
      ].join("\n");
    }
    case "calcular_entrega": {
      const cfg = await lerConfig();
      const km = await distanciaAteCliente(
        { endereco: cfg.fabrica_endereco, cep: cfg.fabrica_cep, lat: cfg.fabrica_lat, lng: cfg.fabrica_lng },
        { logradouro: entrada.logradouro, numero: entrada.numero, bairro: entrada.bairro, cidade: entrada.cidade, cep: entrada.cep, uf: "RJ" },
      ).catch(() => null);
      if (km == null) return "Não consegui achar esse endereço no mapa. Peça a rua, o número e o bairro, ou diga que a equipe confirma a taxa no pedido.";
      if (foraDoRaio(km, cfg)) return `Distância ${km.toFixed(1)} km: fora da área de entrega. Ofereça a retirada ou chame a equipe.`;
      const longe = taxaAbaixoDoMinimo(km, cfg);
      const tabela = tabelaDaEntrega({ cidade: entrada.cidade, bairro: entrada.bairro }, km);
      const regiao = regiaoDoEndereco({ cidade: entrada.cidade, bairro: entrada.bairro });
      const semData = semDataNoPedido({ cidade: entrada.cidade, bairro: entrada.bairro });
      const juntando = semData ? await rotaJuntandoDe({ cidade: entrada.cidade, bairro: entrada.bairro }).catch(() => null) : null;
      const rotas = regiao && !semData ? await proximasRotas(regiao).catch(() => []) : [];
      return `Distância pela rua: ${km.toFixed(1)} km. Taxa de entrega: ${formatarReais(taxaEntregaSugerida(km, cfg))}${
        longe != null ? ` com ${pedidoMinimo(km, cfg)} caixas ou mais; abaixo disso a taxa é ${formatarReais(longe)} (R$ 2 por km, lugar acima de ${TAXA_LONGE.a_partir_km} km). Diga as duas ao cliente` : ""
      }. Pedido mínimo para entrega: ${pedidoMinimo(km, cfg)} caixas (o 1º pedido pode ser menor, encaixado na rota da região).${
        cfgRobo.emergencial_ligada && taxaEmergencial(km, cfgRobo.emergencial_faixas) != null
          ? ` Rota emergencial (só caso extremo, abaixo do mínimo, equipe confirma): ${formatarReais(taxaEmergencial(km, cfgRobo.emergencial_faixas)!)}.`
          : ""
      }${
        entrada.logradouro ? "" : " (Cálculo pela cidade/bairro: o valor final sai com o endereço completo no pedido.)"
      }${
        tabela
          ? ` Preço: vale a tabela de ${TABELAS_DE_PRECO[tabela].nome} (veja ver_catalogo com a cidade e o bairro). Link de pedido: ${linkDaRegiao(tabela)}`
          : ""
      }${
        semData
          ? ` Nesta região o pedido sai sem data: não fale o dia da entrega. Leve o cliente a fazer o pedido agora, que vamos montar a rota o mais rápido possível; a equipe avisa com 1 dia de antecedência.${
              juntando ? ` (Só para você, não diga ao cliente: ${resumoJuntando(juntando)}.)` : ""
            }`
          : rotas.length
          ? ` Rota já marcada para essa região: ${rotas.slice(0, 2).map((r) => formatarData(r.data)).join(" e ")}. Sugira esse dia no pedido; a equipe confirma.`
          : ""
      }`;
    }
    case "pedidos_do_cliente": {
      const pedidos = await consultar<{ numero: number; status: string; data_agendada: string; total_centavos: number; codigo_acompanhamento: string | null; tipo: string; observacoes: string | null }>(
        `select p.numero, p.status, p.data_agendada, p.total_centavos, p.codigo_acompanhamento, p.tipo, p.observacoes
           from pedidos p join clientes c on c.id = p.cliente_id
          where c.whatsapp = $1 order by p.criado_em desc limit 5`,
        [c.whatsapp],
      );
      if (!pedidos.length) return "Nenhum pedido com este WhatsApp.";
      const nomes: Record<string, string> = {
        novo: "recebido, aguardando confirmação",
        confirmado: "confirmado",
        separado: "separado",
        saiu_para_entrega: "saiu para entrega",
        aguardando_retirada: "pronto para retirada",
        entregue: "entregue",
        cancelado: "cancelado",
      };
      return pedidos
        .map(
          (p) =>
            `Pedido nº ${p.numero} · ${p.tipo} ${diaACombinar(p) ? "com dia a combinar pela equipe" : `em ${formatarData(p.data_agendada)}`} · ${nomes[p.status] ?? p.status} · ${formatarReais(p.total_centavos)}${
              p.codigo_acompanhamento ? ` · acompanhar: ${SITE}/pedir/p/${p.codigo_acompanhamento}` : ""
            }`,
        )
        .join("\n");
    }
    case "atualizar_contato": {
      const etapa = (ETAPAS as readonly string[]).includes(entrada.etapa) ? entrada.etapa : null;
      await consultar(
        `update whatsapp_contatos set
            nome = coalesce(nullif($2, ''), nome), loja = coalesce(nullif($3, ''), loja), cidade = coalesce(nullif($4, ''), cidade),
            etapa = coalesce($5, etapa),
            observacoes = case when nullif($6, '') is null then observacoes else left($6, 1000) end
          where id = $1`,
        [c.id, entrada.nome?.slice(0, 80) ?? "", entrada.loja?.slice(0, 80) ?? "", entrada.cidade?.slice(0, 80) ?? "", etapa, entrada.observacao ?? ""],
      );
      if (etapa) efeitos.etapa = etapa;
      return "Anotado.";
    }
    case "registrar_feedback": {
      const tipo = entrada.tipo === "reclamacao" ? "reclamacao" : "elogio";
      const resumo = String(entrada.resumo ?? "").slice(0, 600);
      const publicar = (entrada as unknown as { pode_publicar?: boolean }).pode_publicar === true;
      await consultar(`insert into whatsapp_feedbacks (contato_id, tipo, resumo, pode_publicar) values ($1, $2, $3, $4)`, [c.id, tipo, resumo, publicar]);
      const quem = c.nome || c.nome_perfil || formatarWhatsapp(c.whatsapp);
      if (tipo === "reclamacao") {
        efeitos.chamouEquipe = `Reclamação: ${resumo}`;
        efeitos.pausou = true;
        await consultar(
          `update whatsapp_contatos set reclamacao_aberta = true, robo_pausado_ate = now() + make_interval(hours => $2),
              observacoes = right(concat_ws(E'\n', observacoes, 'Reclamação: ' || $3), 1000) where id = $1`,
          [c.id, Math.max(cfgRobo.pausa_equipe_horas, 1), resumo],
        );
        await avisarEquipe(`⚠️ Reclamação no WhatsApp: ${quem}`, resumo, `/whatsapp/${c.id}`, `whatsapp-${c.id}`);
        return "Reclamação registrada e equipe avisada. Diga ao cliente, em 1 ou 2 frases, que sente muito, que a equipe já recebeu e vai resolver com ele por aqui. Não prometa reembolso, troca nem desconto.";
      }
      await avisarEquipe(`💜 Elogio no WhatsApp: ${quem}`, `${resumo}${publicar ? " (pode postar)" : ""}`, `/whatsapp/${c.id}`);
      return publicar
        ? "Elogio registrado, com autorização para postar. Agradeça de novo e siga a conversa (se fizer sentido, ofereça o próximo pedido)."
        : "Elogio registrado. Se ainda não perguntou, pergunte se podemos postar o elogio dele nas nossas redes; se ele autorizar, chame registrar_feedback de novo com pode_publicar true.";
    }
    case "chamar_equipe": {
      const motivo = (entrada.motivo ?? "").slice(0, 300);
      efeitos.chamouEquipe = motivo;
      const conf = await lerConfig();
      const pausa = pausaAoChamarEquipe(conf.horario_abertura, conf.horario_fechamento, cfgRobo.pausa_equipe_horas);
      efeitos.pausou ||= pausa > 0;
      await consultar(
        `update whatsapp_contatos set robo_pausado_ate = case when $2 > 0 then now() + make_interval(mins => $2) else robo_pausado_ate end,
            observacoes = right(concat_ws(E'\n', observacoes, 'Equipe chamada: ' || $3), 1000) where id = $1`,
        [c.id, pausa, motivo],
      );
      await avisarEquipe(`🙋 WhatsApp: ${c.nome || c.nome_perfil || formatarWhatsapp(c.whatsapp)}`, motivo, `/whatsapp/${c.id}`, `whatsapp-${c.id}`);
      if (!pausa) {
        return `Equipe avisada, mas está fora do horário: volta ${voltaDaEquipe(conf.horario_abertura)}. Diga isso ao cliente em 1 frase e continue ajudando no que puder até lá (tirar dúvidas, montar o pedido pelo link). Não chame a equipe de novo pelo mesmo motivo.`;
      }
      return "Equipe avisada. Diga ao cliente, em 1 frase, que uma pessoa da equipe vai continuar o atendimento por aqui em breve.";
    }
    case "fazer_pedido": {
      // etapa, lead e aviso à equipe já saem de lá
      return (await fazerPedido(entrada as unknown as Parameters<typeof fazerPedido>[0], c, SITE)).texto;
    }
    case "anotar_degustacao": {
      const dados = [c.id, (entrada.endereco ?? "").slice(0, 200), (entrada.cidade ?? "").slice(0, 80), (entrada.observacao ?? "").slice(0, 500)];
      // o robô não marca dia: a equipe entra em contato e agenda. Pedido ainda aberto do mesmo cliente é atualizado, não repetido
      const [aberta] = await consultar(
        `update degustacoes set endereco = coalesce(nullif($2, ''), endereco), cidade = coalesce(nullif($3, ''), cidade), observacoes = coalesce(nullif($4, ''), observacoes)
          where id = (select id from degustacoes where contato_id = $1 and status = 'pedida' order by criado_em desc limit 1) returning id`,
        dados,
      );
      if (!aberta) {
        await consultar(
          `insert into degustacoes (contato_id, nome, loja, whatsapp, endereco, cidade, observacoes)
           select id, coalesce(nome, nome_perfil), loja, whatsapp, $2, $3, nullif($4, '') from whatsapp_contatos where id = $1`,
          dados,
        );
        await avisarEquipe(
          `🍨 Quer degustação: ${c.nome || c.nome_perfil || formatarWhatsapp(c.whatsapp)}`,
          `${[entrada.endereco, entrada.cidade].filter(Boolean).join(" · ")} · entre em contato para agendar`,
          "/whatsapp/degustacoes",
        );
      }
      await consultar(`update whatsapp_contatos set etapa = 'negociando' where id = $1 and etapa in ('novo', 'conversando', 'interessado')`, [c.id]);
      if (c.lead_atacado_id) await consultar(`update leads_atacado set status = 'degustacao' where id = $1 and status in ('novo', 'em_contato')`, [c.lead_atacado_id]);
      return "Interesse anotado, sem dia marcado. Diga ao cliente que vamos agendar a degustação e que a equipe entrará em contato para combinar o dia.";
    }
    default:
      return "Ferramenta desconhecida.";
  }
}

let cliente: Anthropic | null = null;
const claude = () => (cliente ??= new Anthropic());

export function iaConfigurada() {
  return Boolean(process.env.ANTHROPIC_API_KEY);
}

/**
 * Escreve a resposta do vendedor para as mensagens novas do cliente.
 * `tarefa` serve para o follow-up ("o cliente parou de responder...").
 */
export async function responder(
  c: Contato,
  historico: MensagemHistorico[],
  cfgRobo: ConfigRobo,
  opcoes: { imagens?: ImagemTurno[]; tarefa?: string } = {},
): Promise<{ texto: string; efeitos: Efeitos }> {
  const cfg = await lerConfig();
  const efeitos: Efeitos = { chamouEquipe: null, pausou: false, etapa: null, imagens: [] };
  const msgs = montarHistorico(historico);

  // imagens e a tarefa entram na última mensagem do cliente (só neste turno; o banco guarda "[foto]")
  const ultima = msgs[msgs.length - 1];
  const extra: Anthropic.Beta.BetaContentBlockParam[] = [
    ...(opcoes.imagens ?? []).map((i) => ({ type: "image" as const, source: { type: "base64" as const, media_type: i.mime, data: i.base64 } })),
  ];
  const conteudoUltima: Anthropic.Beta.BetaContentBlockParam[] = [
    ...extra,
    { type: "text", text: typeof ultima.content === "string" ? ultima.content : "" },
  ];
  msgs[msgs.length - 1] = { role: "user", content: conteudoUltima };
  const equipe = falasDaEquipe(historico);
  // contexto do lead e tarefa do momento: mensagem de sistema no fim, para não quebrar o cache do prompt fixo
  msgs.push({ role: "system", content: `${contextoContato(c, cfg, await respostasDoFormulario(c.lead_atacado_id))}${equipe ? `\n\n${equipe}` : ""}${opcoes.tarefa ? `\n\nTAREFA AGORA: ${opcoes.tarefa}` : ""}` });

  const modelo = cfgRobo.modelo_ia || "claude-opus-5-5";
  for (let volta = 0; volta < 6; volta++) {
    const r = await claude().beta.messages.create({
      model: modelo,
      max_tokens: 8000,
      // o Haiku não tem modelo reserva no servidor
      ...(modelo.includes("haiku") ? {} : { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const }),
      cache_control: { type: "ephemeral" },
      output_config: { effort: "low" },
      // instruções e ferramentas são iguais para todos os clientes: guardadas por 1 h, a próxima conversa paga 5% delas
      system: [{ type: "text", text: promptSistema(cfg, cfgRobo), cache_control: { type: "ephemeral", ttl: "1h" } }],
      tools: cfgRobo.degustacao_ligada ? [...FERRAMENTAS, FAZER_PEDIDO, DEGUSTACAO] : [...FERRAMENTAS, FAZER_PEDIDO],
      messages: msgs,
    });

    await registrarGastoIa(r.model, r.usage).catch((e) => console.error("gasto ia", e));

    if (r.stop_reason === "refusal") {
      await executar("chamar_equipe", { motivo: "A IA não conseguiu responder esta conversa." }, c, cfgRobo, efeitos);
      return { texto: "Vou chamar alguém da equipe para te responder aqui, só um instante 🙏", efeitos };
    }

    // a resposta não seguiu o formato das ferramentas: descarta e pede de novo
    if ((r.stop_reason as string) === "schema_enforcement_failed") continue;

    const usos = r.content.filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === "tool_use");
    if (r.stop_reason !== "tool_use" || !usos.length) {
      const texto = r.content
        .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text")
        .map((b) => b.text)
        .join("\n\n")
        .trim();
      return { texto, efeitos };
    }

    msgs.push({ role: "assistant", content: r.content as Anthropic.Beta.BetaContentBlockParam[] });
    const resultados = await Promise.all(
      usos.map(async (u): Promise<Anthropic.Beta.BetaToolResultBlockParam> => {
        try {
          return { type: "tool_result", tool_use_id: u.id, content: await executar(u.name, u.input as Record<string, string>, c, cfgRobo, efeitos) };
        } catch (e) {
          console.error("vendedor ferramenta", u.name, e);
          return { type: "tool_result", tool_use_id: u.id, content: "Erro ao consultar. Siga sem essa informação ou chame a equipe.", is_error: true };
        }
      }),
    );
    msgs.push({ role: "user", content: resultados });
  }
  return { texto: "", efeitos };
}

// US$ por milhão de tokens: entrada, saída, leitura de cache, escrita de cache (5 min = 1,25x a entrada; 1 h = 2x)
const PRECOS: Record<string, [number, number, number, number]> = {
  "claude-opus-5-6": [4, 20, 0.2, 5],
  "claude-sonnet-5-6": [2, 10, 0.1, 2.5],
  "claude-opus-5-5": [4, 20, 0.2, 5],
  "claude-sonnet-5-5": [2, 10, 0.1, 2.5],
  "claude-haiku-5-5": [0.1, 0.5, 0.01, 0.125],
};

/** Custo estimado de uma chamada, em dólares (preço de tabela; o real vem na conta da Anthropic). */
export function custoIa(
  modelo: string,
  u: {
    input_tokens: number;
    output_tokens: number;
    cache_read_input_tokens?: number | null;
    cache_creation_input_tokens?: number | null;
    cache_creation?: { ephemeral_1h_input_tokens: number } | null;
  },
) {
  const [ent, sai, ler, gravar] = PRECOS[modelo] ?? PRECOS["claude-opus-5-5"];
  return (u.input_tokens * ent + u.output_tokens * sai + (u.cache_read_input_tokens ?? 0) * ler + (u.cache_creation_input_tokens ?? 0) * gravar + (u.cache_creation?.ephemeral_1h_input_tokens ?? 0) * (2 * ent - gravar)) / 1e6;
}

/** A Anthropic recusou por falta de saldo (402, ou 400 "credit balance is too low"). */
export function semSaldoIa(e: unknown): boolean {
  if (!(e instanceof Anthropic.APIError)) return false;
  return e.status === 402 || (e.status === 400 && /credit balance/i.test(e.message));
}

/** O robô parou por falta de saldo: apita uma vez, até alguém pôr saldo novo em ⚙️ Robô. */
export async function avisarSemSaldo() {
  const [primeira] = await consultar(`update whatsapp_config set ia_aviso_acabou = true, ia_aviso_pouco = true where id and not ia_aviso_acabou returning id`);
  if (!primeira) return;
  await avisarEquipe(
    "🔴 Robô do WhatsApp parado: sem saldo na IA",
    "Ponha saldo na Anthropic e atualize o saldo em ⚙️ Robô: ele responde sozinho quem ficou esperando.",
    "/whatsapp/config",
    "saldo-ia",
  );
}

/** Soma o gasto no banco e apita no celular quando restar ~US$ 3, ~US$ 1 e quando o saldo acabar. */
async function registrarGastoIa(modelo: string, usage: Parameters<typeof custoIa>[1]) {
  const custo = custoIa(modelo, usage);
  const s = await consultarUm<{ saldo: number; gasto: number; pouco: boolean; acabou: boolean }>(
    `update whatsapp_config set ia_gasto_usd = ia_gasto_usd + $1 where id
     returning ia_saldo_usd::float8 saldo, ia_gasto_usd::float8 gasto, ia_aviso_pouco pouco, ia_aviso_acabou acabou`,
    [custo],
  );
  if (!s || s.saldo <= 0) return;
  const resta = s.saldo - s.gasto;
  if (resta <= 0 && !s.acabou) {
    await consultar(`update whatsapp_config set ia_aviso_acabou = true, ia_aviso_pouco = true where id`);
    await avisarEquipe(
      "🔴 Saldo da IA do WhatsApp acabou",
      `Gasto estimado US$ ${s.gasto.toFixed(2)} de US$ ${s.saldo.toFixed(2)}. Ponha saldo na Anthropic, senão o robô para de responder.`,
      "/whatsapp/config",
      "saldo-ia",
    );
  } else if (resta > 0 && resta <= 1 && resta + custo > 1) {
    // 2º aviso: cruzou US$ 1 nesta resposta (sem coluna nova: só apita na passagem)
    await avisarEquipe(
      "🟠 Saldo da IA do WhatsApp quase no fim",
      `Restam cerca de US$ ${resta.toFixed(2)} (umas ${Math.floor(resta / 0.02)} respostas). Ponha saldo na Anthropic.`,
      "/whatsapp/config",
      "saldo-ia",
    );
  } else if (resta <= Math.min(3, s.saldo * 0.5) && !s.pouco) {
    await consultar(`update whatsapp_config set ia_aviso_pouco = true where id`);
    await avisarEquipe(
      "🟡 Saldo da IA do WhatsApp acabando",
      `Restam cerca de US$ ${resta.toFixed(2)} de US$ ${s.saldo.toFixed(2)}.`,
      "/whatsapp/config",
      "saldo-ia",
    );
  }
}

/** Lead do formulário /atacado com o mesmo WhatsApp: liga ao contato e copia nome e cidade. */
export async function ligarLeadDoFormulario(contatoId: string, whatsapp: string) {
  await consultarUm(
    `update whatsapp_contatos w set lead_atacado_id = l.id, nome = coalesce(w.nome, l.nome), cidade = coalesce(w.cidade, l.cidade),
            origem = case when w.origem = 'whatsapp' then 'formulario' else w.origem end
       from (select id, nome, cidade from leads_atacado where whatsapp = $2 order by criado_em desc limit 1) l
      where w.id = $1 and w.lead_atacado_id is null`,
    [contatoId, whatsapp],
  );
}
