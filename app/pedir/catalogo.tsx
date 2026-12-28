"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { configAtacado } from "@/lib/leads-config";
import { formatarReais, percentualDe } from "@/lib/regras/dinheiro";
import { embedInstagram } from "@/lib/regras/catalogo";
import { motivoSemEntrega, proximoDiaComEntrega } from "@/lib/regras/funcionamento";
import { formatarData, somarDias } from "@/lib/regras/horario";
import { CAMPOS_ORIGEM } from "@/lib/regras/lead";
import { calcularDescontos, type RegraDesconto } from "@/lib/regras/pedido";
import CalculadoraLucro from "./calculadora-lucro";
import Carrossel from "./carrossel";
import { CHEFE_DE_ROTAS, HORARIO_EQUIPE, RESPONSAVEL_VENDAS } from "@/lib/contatos-equipe";
import { aplicarTabela, REGIOES_DE_PRECO, regiaoDePreco, TABELAS_DE_PRECO, type RegiaoDePreco } from "@/lib/regras/preco-regiao";
import { ROTA_SEMANAL, semDataNoPedido } from "@/lib/regras/rota-semanal";
import { descontoPrimeiroPedido, PRIMEIRO_PEDIDO } from "@/lib/regras/primeiro-pedido";
import { linkWhatsapp } from "@/lib/regras/telefone";
import InstalarApp from "@/components/instalar-app";
import { alterarPedidoCatalogo, conferirPrecoRegiao, conferirPrimeiroPedido, enviarPedidoCatalogo, type ResultadoEntrega } from "./acoes";

export type ItemCatalogo = {
  id: string;
  sabor: string;
  nome: string;
  linha: string;
  linha_id: string;
  categoria: "acai" | "sorvete" | "outros";
  tamanho_litros: number | null;
  preco_centavos: number;
  /** foto do sabor ou, sem ela, a foto da caixa da linha */
  foto: string | null;
  foto_propria: boolean;
  video: string | null;
};

type Props = {
  itens: ItemCatalogo[];
  regras: (RegraDesconto & { nome: string })[];
  cartaoPct: number;
  hoje: string;
  whatsapp: string;
  horario: string;
  /** endereço da loja para retirada (Configurações) */
  enderecoLoja: string;
  /** cliente corrigindo um pedido que ainda não foi confirmado (veio do link de acompanhamento) */
  editando?: Edicao | null;
  /** aba de uma região com tabela própria (/pedir/angra, /pedir/paracambi): o cadastro vem antes do catálogo, para mostrar o preço certo do endereço */
  abaRegiao?: RegiaoDePreco | null;
};

export type Edicao = {
  codigo: string;
  numero: number;
  loja: string;
  itens: Record<string, number>;
  tipo: "entrega" | "retirada";
  pagamento: "pix" | "dinheiro" | "cartao_credito";
  data: string;
  /** endereço em região que pede sem data: a equipe combina o dia */
  sem_data?: boolean;
  /** tabela da região que o pedido paga na entrega */
  preco_regiao?: RegiaoDePreco | null;
  /** distância do cadastro (servidor) */
  distancia_km?: number | null;
  /** taxa que o servidor vai cobrar na alteração (pela distância do cadastro); null = a definir */
  taxa_centavos?: number | null;
  /** taxa se ficar abaixo do mínimo (acima de 100 km) */
  taxa_abaixo_centavos?: number | null;
  minimo?: number | null;
};

type Fbq = (acao: string, evento: string, dados?: Record<string, unknown>) => void;
const fbq: Fbq = (...args) => (window as unknown as { fbq?: Fbq }).fbq?.(...args);

const CHAVE_ORIGEM = "startop_origem";
const CHAVE_DADOS = "startop_cliente";
const CHAVE_PEDIDOS = "startop_pedidos";
const CHAVE_CARRINHO = "startop_carrinho";
const VALIDADE_ORIGEM_MS = 30 * 24 * 3600 * 1000;

/** Mesma origem do formulário do atacado: o anúncio que trouxe a pessoa vale por 30 dias. */
function origemDaVisita(): string {
  const atual = new URLSearchParams(window.location.search);
  const temCampanha = CAMPOS_ORIGEM.some((c) => c !== "ref" && atual.get(c));
  try {
    if (temCampanha) {
      localStorage.setItem(CHAVE_ORIGEM, JSON.stringify({ busca: atual.toString(), em: Date.now() }));
      return atual.toString();
    }
    const salvo = JSON.parse(localStorage.getItem(CHAVE_ORIGEM) ?? "null") as { busca: string; em: number } | null;
    if (salvo && Date.now() - salvo.em < VALIDADE_ORIGEM_MS) return salvo.busca;
  } catch {
    // sem localStorage: segue com o link atual
  }
  return atual.toString();
}

function ler<T>(chave: string, padrao: T): T {
  try {
    return (JSON.parse(localStorage.getItem(chave) ?? "null") as T) ?? padrao;
  } catch {
    return padrao;
  }
}

function mascaraWhatsapp(v: string) {
  const d = v.replace(/\D/g, "").slice(0, 11);
  if (d.length <= 2) return d.length ? `(${d}` : "";
  if (d.length <= 7) return `(${d.slice(0, 2)}) ${d.slice(2)}`;
  return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
}

const sem = (t: string) => t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

const ABAS = [
  { id: "acai", nome: "Açaí", icone: "🫐" },
  { id: "sorvete", nome: "Sorvete", icone: "🍨" },
  { id: "outros", nome: "Outros", icone: "🥄" },
] as const;

const PAGAMENTOS = [
  { id: "pix", nome: "Pix" },
  { id: "dinheiro", nome: "Dinheiro" },
  { id: "cartao_credito", nome: "Cartão" },
] as const;

type Dados = {
  whatsapp: string;
  loja: string;
  responsavel: string;
  cep: string;
  logradouro: string;
  numero: string;
  bairro: string;
  cidade: string;
  uf: string;
};

const DADOS_VAZIOS: Dados = { whatsapp: "", loja: "", responsavel: "", cep: "", logradouro: "", numero: "", bairro: "", cidade: "", uf: "" };

type PedidoSalvo = { codigo: string; numero: number; em: number };

const campo =
  "min-h-12 w-full rounded-xl border border-white/15 bg-white/[0.06] px-3.5 text-base text-white placeholder:text-white/35 outline-none focus:border-amarelo/70 focus:ring-2 focus:ring-amarelo/25";

export default function Catalogo({ itens: itensNormais, regras: regrasNormais, cartaoPct, hoje, whatsapp, horario, enderecoLoja, editando = null, abaRegiao = null }: Props) {
  const [tela, setTela] = useState<"cadastro" | "catalogo" | "dados" | "pronto">(abaRegiao && !editando ? "cadastro" : "catalogo");
  const [aba, setAba] = useState<(typeof ABAS)[number]["id"]>("acai");
  // açaí vem em caixa de 10 L e de 5 L: mostra um tamanho por vez para não misturar
  // alterando: abre no tamanho dos itens do pedido
  const [tamanho, setTamanho] = useState(() => {
    const id = editando && Object.keys(editando.itens).find((k) => itensNormais.find((i) => i.id === k)?.categoria === "acai");
    return Number(itensNormais.find((i) => i.id === id)?.tamanho_litros ?? 10);
  });
  const [busca, setBusca] = useState("");
  const [qtd, setQtd] = useState<Record<string, number>>({});
  const [dados, setDados] = useState<Dados>(DADOS_VAZIOS);
  const [tipo, setTipo] = useState<"entrega" | "retirada">(editando?.tipo ?? "entrega");
  const [pagamento, setPagamento] = useState<(typeof PAGAMENTOS)[number]["id"]>(editando?.pagamento ?? "pix");
  // pedido com 1 dia de antecedência (alta demanda). Alterando, mantém o dia que já estava marcado.
  // segunda e festas de fim de ano não têm entrega: os botões rápidos pulam esses dias
  const dia1 = proximoDiaComEntrega(somarDias(hoje, 1));
  const dia2 = proximoDiaComEntrega(somarDias(dia1, 1));
  const [data, setData] = useState(editando && editando.data >= hoje && !motivoSemEntrega(editando.data) ? editando.data : dia1);
  const [avisoDia, setAvisoDia] = useState("");
  const [obs, setObs] = useState("");
  const [armadilha, setArmadilha] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [aviso, setAviso] = useState("");
  const [pronto, setPronto] = useState<{ codigo: string; numero: number; mensagem: string; alterado?: boolean } | null>(null);
  const [meus, setMeus] = useState<PedidoSalvo[]>([]);
  const [aberto, setAberto] = useState<ItemCatalogo | null>(null);
  const [enviando, iniciar] = useTransition();
  const [frete, setFrete] = useState<ResultadoEntrega | "calculando">(null);
  // tabela da região que o endereço paga: quem decide é o servidor (e confere de novo ao gravar)
  const [tabelaDoEndereco, setTabelaDoEndereco] = useState<RegiaoDePreco | null>(null);
  const precoRegiao = tipo === "entrega" ? (editando ? (editando.preco_regiao ?? null) : tabelaDoEndereco) : null;
  const { itens, regras } = useMemo(() => {
    if (!precoRegiao) return { itens: itensNormais, regras: regrasNormais };
    const r = aplicarTabela(precoRegiao, itensNormais);
    return { itens: r.produtos, regras: r.regras };
  }, [precoRegiao, itensNormais, regrasNormais]);
  // desconto do 1º pedido: o servidor diz se este WhatsApp/endereço ainda não pediu (e confere de novo ao gravar)
  const [direito1, setDireito1] = useState<boolean | null>(null);
  const inicio = useRef(0);

  // volta com o que a pessoa já tinha: dados da loja, carrinho e pedidos anteriores (só neste aparelho)
  useEffect(() => {
    inicio.current = Date.now();
    origemDaVisita();
    const salvos = ler<Partial<Dados>>(CHAVE_DADOS, {});
    // alterando um pedido: começa com os itens dele, não com o carrinho guardado
    const carrinho = editando ? editando.itens : ler<Record<string, number>>(CHAVE_CARRINHO, {});
    const validos = new Set(itensNormais.map((i) => i.id));
    // eslint-disable-next-line react-hooks/set-state-in-effect -- localStorage só existe no navegador
    setDados((d) => ({ ...d, ...salvos }));
    setQtd(Object.fromEntries(Object.entries(carrinho).filter(([id, q]) => validos.has(id) && q > 0)));
    setMeus(ler<PedidoSalvo[]>(CHAVE_PEDIDOS, []).slice(0, 5));
  }, [itensNormais, editando]);

  useEffect(() => {
    if (editando) return;
    try {
      localStorage.setItem(CHAVE_CARRINHO, JSON.stringify(qtd));
    } catch {}
  }, [qtd, editando]);

  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [tela]);

  // distância e taxa pela rua assim que o endereço está preenchido (espera a pessoa parar de digitar)
  const { cep, logradouro, numero, bairro, cidade, uf, whatsapp: zap } = dados;
  // cliente de região com tabela própria já vê o preço dele nos sabores, sem esperar a tela final
  const calcularAgora = tela === "dados" || (tela === "catalogo" && regiaoDePreco({ cidade, bairro }) != null);
  useEffect(() => {
    if (!calcularAgora || tipo !== "entrega" || editando || !logradouro || !bairro) return;
    let valido = true;
    const t = setTimeout(async () => {
      setFrete("calculando");
      const r = await conferirPrecoRegiao({ cep, logradouro, numero, bairro, cidade, uf, whatsapp: zap }).catch(() => null);
      if (!valido) return;
      setFrete(r?.entrega ?? null);
      if (r) setTabelaDoEndereco(r.preco_regiao);
    }, 900);
    return () => {
      valido = false;
      clearTimeout(t);
    };
  }, [calcularAgora, tipo, editando, cep, logradouro, numero, bairro, cidade, uf, zap]);

  // rota longa (Angra, Paraty, Paracambi): o cliente pede sem escolher data (o servidor confere de novo ao gravar)
  const semData = tipo === "entrega" && (editando ? Boolean(editando.sem_data) : semDataNoPedido({ cidade, bairro }));
  // região com tabela própria: o entregador liga para quem vai receber
  const dizQuemRecebe = tipo === "entrega" && !editando && regiaoDePreco({ cidade, bairro }) != null;

  useEffect(() => {
    if (tela !== "dados" || tipo !== "entrega") return;
    if (!editando && (zap.replace(/\D/g, "").length < 10 || (!logradouro && !cep))) return;
    let valido = true;
    const t = setTimeout(async () => {
      const r = await conferirPrimeiroPedido(editando ? { codigo: editando.codigo } : { whatsapp: zap, cep, logradouro, numero }).catch(() => null);
      if (valido) setDireito1(r);
    }, 900);
    return () => {
      valido = false;
      clearTimeout(t);
    };
  }, [tela, tipo, editando, zap, cep, logradouro, numero]);

  const abasComItens = ABAS.filter((a) => itens.some((i) => i.categoria === a.id));
  const termo = sem(busca.trim());
  const tamanhosDaAba = useMemo(
    () => [...new Set(itens.filter((i) => i.categoria === aba && i.tamanho_litros).map((i) => Number(i.tamanho_litros)))].sort((a, b) => b - a),
    [itens, aba],
  );
  const separarTamanho = !termo && tamanhosDaAba.length > 1;
  const tamanhoAtivo = tamanhosDaAba.includes(tamanho) ? tamanho : tamanhosDaAba[0];
  const visiveis = useMemo(
    () =>
      termo
        ? itens.filter((i) => sem(`${i.nome} ${i.linha}`).includes(termo))
        : itens.filter((i) => i.categoria === aba && (!separarTamanho || Number(i.tamanho_litros) === tamanhoAtivo)),
    [itens, aba, termo, separarTamanho, tamanhoAtivo],
  );
  // seções por linha e tamanho: "Açaí tradicional · caixa 10 L" nunca mistura com a de 5 L
  const porLinha = useMemo(() => {
    const m = new Map<string, ItemCatalogo[]>();
    for (const i of [...visiveis].sort((a, b) => Number(b.tamanho_litros ?? 0) - Number(a.tamanho_litros ?? 0))) {
      const chave = i.tamanho_litros ? `${i.linha} · caixa ${Number(i.tamanho_litros)} litros` : i.linha;
      m.set(chave, [...(m.get(chave) ?? []), i]);
    }
    return [...m];
  }, [visiveis]);

  const produtos = useMemo(() => new Map(itens.map((i) => [i.id, i])), [itens]);
  const escolhidos = itens.filter((i) => (qtd[i.id] ?? 0) > 0).map((i) => ({ produto_id: i.id, quantidade: qtd[i.id] }));
  const descontos = calcularDescontos(escolhidos, produtos, regras);
  const subtotal = escolhidos.reduce((s, i) => s + produtos.get(i.produto_id)!.preco_centavos * i.quantidade, 0);
  const desconto = [...descontos.values()].reduce((s, v) => s + v, 0);
  const caixas = escolhidos.reduce((s, i) => s + (produtos.get(i.produto_id)!.categoria === "outros" ? 0 : i.quantidade), 0);
  const desconto1 = Math.min(descontoPrimeiroPedido(caixas, direito1 === true, tipo === "entrega"), subtotal - desconto);
  const acrescimo = pagamento === "cartao_credito" ? percentualDe(subtotal - desconto - desconto1, cartaoPct) : 0;
  // na alteração o endereço é o do cadastro: a taxa vem do servidor, não do cálculo pelo mapa
  const taxaBase = editando
    ? { taxa: editando.taxa_centavos ?? 0, abaixo: editando.taxa_abaixo_centavos ?? null, minimo: editando.minimo ?? null }
    : frete && frete !== "calculando"
      ? { taxa: frete.taxa_centavos, abaixo: frete.taxa_abaixo_centavos, minimo: frete.minimo }
      : null;
  // acima de 100 km, pedido abaixo do mínimo paga por km (mesma regra do servidor)
  const taxaAbaixo = taxaBase?.abaixo != null && taxaBase.minimo != null && caixas < taxaBase.minimo ? taxaBase.abaixo : null;
  const taxaEntrega = tipo !== "entrega" || !taxaBase ? 0 : (taxaAbaixo ?? taxaBase.taxa);
  const total = subtotal - desconto - desconto1 + acrescimo + taxaEntrega;
  const semDireito1 = tipo === "entrega" && direito1 === false && caixas >= PRIMEIRO_PEDIDO.minimo_caixas;
  const unidades = escolhidos.reduce((s, i) => s + i.quantidade, 0);

  const mudar = (id: string, delta: number) => setQtd((q) => ({ ...q, [id]: Math.max(0, Math.min(500, (q[id] ?? 0) + delta)) }));
  const muda = (k: keyof Dados) => (e: React.ChangeEvent<HTMLInputElement>) => setDados((d) => ({ ...d, [k]: e.target.value }));

  async function buscarCep(valor: string) {
    const cep = valor.replace(/\D/g, "");
    if (cep.length !== 8) return;
    setAviso("Buscando CEP…");
    try {
      const r = await fetch(`https://viacep.com.br/ws/${cep}/json/`);
      const d = await r.json();
      if (d.erro) setAviso("CEP não encontrado. Preencha o endereço.");
      else {
        setAviso("");
        setDados((x) => ({ ...x, logradouro: d.logradouro || x.logradouro, bairro: d.bairro || x.bairro, cidade: d.localidade || x.cidade, uf: d.uf || x.uf }));
      }
    } catch {
      setAviso("Não deu para buscar o CEP. Preencha o endereço.");
    }
  }

  /** Aba da região: confere o endereço e só então abre o catálogo, já com o preço certo. */
  function entrarNoCatalogo(e: React.FormEvent) {
    e.preventDefault();
    setErro(null);
    if (zap.replace(/\D/g, "").length < 10) {
      setErro("Confira o telefone: coloque o DDD e o número completo.");
      return;
    }
    iniciar(async () => {
      const r = await conferirPrecoRegiao({ cep, logradouro, numero, bairro, cidade, uf, whatsapp: zap }).catch(() => null);
      if (!r) {
        setErro("Não deu para conferir o endereço agora. Tente de novo.");
        return;
      }
      setFrete(r.entrega);
      setTabelaDoEndereco(r.preco_regiao);
      try {
        localStorage.setItem(CHAVE_DADOS, JSON.stringify(dados));
      } catch {}
      setTela("catalogo");
    });
  }

  function irParaDados() {
    setErro(null);
    if (!editando) fbq("track", "InitiateCheckout", { value: total / 100, currency: "BRL", num_items: unidades });
    setTela("dados");
  }

  function enviar(e: React.FormEvent) {
    e.preventDefault();
    setErro(null);
    iniciar(async () => {
      if (editando) {
        const a = await alterarPedidoCatalogo({ codigo: editando.codigo, tipo, forma_pagamento: pagamento, data, observacoes: obs, itens: escolhidos });
        if (!a.ok) {
          setErro(a.erro);
          return;
        }
        setPronto({ ...a, alterado: true });
        setTela("pronto");
        return;
      }
      const r = await enviarPedidoCatalogo({
        ...dados,
        tipo,
        forma_pagamento: pagamento,
        data,
        observacoes: obs,
        itens: escolhidos,
        busca: origemDaVisita(),
        inicio: inicio.current,
        preco_regiao: precoRegiao,
        armadilha,
      });
      if (!r.ok) {
        if (r.preco_regiao) setTabelaDoEndereco(r.preco_regiao);
        setErro(r.erro);
        return;
      }
      fbq("track", "Purchase", { value: total / 100, currency: "BRL", num_items: unidades });
      const lista = [{ codigo: r.codigo, numero: r.numero, em: Date.now() }, ...ler<PedidoSalvo[]>(CHAVE_PEDIDOS, [])].slice(0, 20);
      try {
        localStorage.setItem(CHAVE_DADOS, JSON.stringify(dados));
        localStorage.setItem(CHAVE_PEDIDOS, JSON.stringify(lista));
        localStorage.removeItem(CHAVE_CARRINHO);
      } catch {}
      setMeus(lista.slice(0, 5));
      setQtd({});
      setPronto(r);
      setTela("pronto");
    });
  }

  const regiaoNaTela = precoRegiao ?? abaRegiao;
  const cabecalho = (
    <header className="sticky top-0 z-20 border-b border-white/10 bg-[#2a0725]/85 pt-[env(safe-area-inset-top)] backdrop-blur">
      <div className="mx-auto flex max-w-2xl items-center gap-3 px-4 py-3">
        {tela === "dados" ? (
          <button onClick={() => setTela("catalogo")} className="-ml-2 rounded-full p-2 text-2xl leading-none text-white/70" aria-label="Voltar ao catálogo">
            ‹
          </button>
        ) : null}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/atacado/logo-startop.png" alt="StarTop" className="h-9 w-auto" />
        <div className="min-w-0 flex-1 leading-tight">
          <div className="truncate text-sm font-extrabold">Catálogo</div>
          <div className="truncate text-xs text-white/55">{editando ? `Alterando o pedido nº ${editando.numero}` : regiaoNaTela ? TABELAS_DE_PRECO[regiaoNaTela].nome : "Rotas semanais"}</div>
        </div>
        <a href={linkWhatsapp(whatsapp, "Olá! Vim pelo catálogo e tenho uma dúvida.")} target="_blank" rel="noreferrer" className="rounded-full bg-emerald-500/15 px-3 py-1.5 text-xs font-bold text-emerald-300 ring-1 ring-emerald-400/30">
          WhatsApp
        </a>
      </div>
    </header>
  );

  if (tela === "pronto" && pronto) {
    return (
      <div>
        {cabecalho}
        <main className="mx-auto max-w-md px-5 pb-16 pt-10 text-center">
          <div className="mx-auto mb-5 flex h-20 w-20 items-center justify-center rounded-full bg-gradient-to-br from-amarelo to-laranja text-4xl text-roxo-escuro shadow-lg shadow-amarelo/25">✓</div>
          <h1 className="text-2xl font-extrabold">Pedido nº {pronto.numero} {pronto.alterado ? "alterado!" : "recebido!"}</h1>
          <p className="mt-2 text-white/70">
            {pronto.alterado
              ? "Pronto, a equipe já recebeu a alteração. Você acompanha cada etapa até a entrega pelo link abaixo."
              : "A equipe confere o estoque e confirma pelo WhatsApp. Você acompanha cada etapa até a entrega pelo link abaixo."}
          </p>
          {tipo === "entrega" && (
            <p className="mt-4 rounded-2xl bg-amarelo/10 p-4 text-left text-sm text-amber-100 ring-1 ring-amarelo/30">
              🚚 <b>Dia da entrega:</b> {semData ? ROTA_SEMANAL.semDataDepois : ROTA_SEMANAL.depois}
            </p>
          )}
          <a
            href={linkWhatsapp(whatsapp, pronto.mensagem)}
            target="_blank"
            rel="noreferrer"
            className="mt-7 flex min-h-14 items-center justify-center rounded-2xl bg-emerald-500 px-4 text-lg font-extrabold text-white shadow-lg shadow-emerald-900/40"
          >
            Avisar no WhatsApp
          </a>
          <Link href={`/pedir/p/${pronto.codigo}`} className="mt-3 flex min-h-14 items-center justify-center rounded-2xl bg-white/[0.06] px-4 text-lg font-bold ring-1 ring-white/15">
            Acompanhar meu pedido
          </Link>
          {/* link comum (página inteira): o catálogo abre do zero já com os itens do pedido */}
          <a href={`/pedir?editar=${pronto.codigo}`} className="mt-3 flex min-h-12 items-center justify-center rounded-2xl px-4 font-bold text-amarelo ring-1 ring-amarelo/40">
            ✏️ Errou algo? Alterar pedido
          </a>
          <p className="mt-1 text-xs text-white/45">Dá para alterar até a equipe confirmar.</p>
          {pronto.alterado ? (
            <Link href="/pedir" className="mt-6 inline-block text-sm font-semibold text-amarelo">
              Fazer outro pedido
            </Link>
          ) : (
            <button onClick={() => setTela("catalogo")} className="mt-6 text-sm font-semibold text-amarelo">
              Fazer outro pedido
            </button>
          )}
          <div className="mt-8 text-left">
            <InstalarApp publico="cliente" />
          </div>
        </main>
      </div>
    );
  }

  if (tela === "cadastro" && abaRegiao) {
    return (
      <div>
        {cabecalho}
        <form onSubmit={entrarNoCatalogo} className="mx-auto max-w-2xl px-4 pb-16 pt-5">
          <h1 className="text-2xl font-extrabold">📍 Catálogo de {TABELAS_DE_PRECO[abaRegiao].nome}</h1>
          <p className="mb-5 mt-1 text-sm text-white/65">Preencha seus dados uma vez para ver os preços da sua região e fazer o pedido.</p>

          <h2 className="mb-2 text-sm font-bold text-white/80">Onde vamos entregar?</h2>
          <div className="mb-5 grid grid-cols-6 gap-3">
            <input className={`${campo} col-span-3`} inputMode="numeric" placeholder="CEP *" aria-label="CEP" required minLength={8} maxLength={9} value={dados.cep} onChange={muda("cep")} onBlur={(e) => buscarCep(e.target.value)} autoComplete="postal-code" />
            <input className={`${campo} col-span-3`} placeholder="Bairro *" aria-label="Bairro" required value={dados.bairro} onChange={muda("bairro")} />
            <input className={`${campo} col-span-4`} placeholder="Rua *" aria-label="Rua" required value={dados.logradouro} onChange={muda("logradouro")} autoComplete="address-line1" />
            <input className={`${campo} col-span-2`} placeholder="Nº *" aria-label="Número" required value={dados.numero} onChange={muda("numero")} />
            <input className={`${campo} col-span-6`} placeholder="Cidade *" aria-label="Cidade" required value={dados.cidade} onChange={muda("cidade")} autoComplete="address-level2" />
            {aviso && <p className="col-span-6 text-sm text-white/60">{aviso}</p>}
          </div>

          <h2 className="mb-2 text-sm font-bold text-white/80">Quem vai receber?</h2>
          <div className="mb-5 grid gap-3">
            <input className={campo} placeholder="Nome da loja *" aria-label="Nome da loja" required minLength={2} value={dados.loja} onChange={muda("loja")} autoComplete="organization" />
            <input className={campo} placeholder="Nome de quem vai receber o pedido *" aria-label="Nome de quem vai receber o pedido" required value={dados.responsavel} onChange={muda("responsavel")} autoComplete="name" />
            <div>
              <input className={campo} type="tel" inputMode="tel" autoComplete="tel" placeholder="Telefone com DDD (WhatsApp) *" aria-label="Telefone com DDD (WhatsApp)" required value={dados.whatsapp} onChange={(e) => setDados((d) => ({ ...d, whatsapp: mascaraWhatsapp(e.target.value) }))} />
              <p className="mt-2 rounded-xl bg-amarelo/10 p-3 text-sm font-semibold text-amber-100 ring-1 ring-amarelo/30">
                📞 Coloque o telefone correto: o entregador vai entrar em contato por esse número.
              </p>
            </div>
          </div>

          {erro && <p className="mb-4 rounded-xl bg-red-500/15 p-3 text-sm font-semibold text-red-200 ring-1 ring-red-500/30">{erro}</p>}
          <button disabled={enviando} className="flex min-h-14 w-full items-center justify-center rounded-2xl bg-gradient-to-br from-amarelo to-laranja text-lg font-extrabold text-roxo-escuro shadow-lg shadow-amarelo/20 disabled:opacity-60">
            {enviando ? "Conferindo o endereço…" : "Ver catálogo e preços"}
          </button>
          <a href="/pedir" className="mt-4 block text-center text-sm font-semibold text-white/60">Sou de outra região</a>
        </form>
      </div>
    );
  }

  if (tela === "dados") {
    const entrega = tipo === "entrega";
    return (
      <div>
        {cabecalho}
        <form onSubmit={enviar} className="mx-auto max-w-2xl px-4 pb-40 pt-5">
          <h1 className="text-2xl font-extrabold">{editando ? `Alterar pedido nº ${editando.numero}` : "Finalizar pedido"}</h1>
          <p className="mb-5 text-sm text-white/60">
            {unidades} {unidades === 1 ? "item" : "itens"} · {formatarReais(subtotal - desconto)}
          </p>

          <section className="mb-5 space-y-1.5 rounded-2xl bg-white/[0.04] p-4 ring-1 ring-white/10">
            {escolhidos.map((i) => {
              const p = produtos.get(i.produto_id)!;
              return (
                <div key={i.produto_id} className="flex items-center justify-between gap-3 text-sm">
                  <span className="min-w-0 truncate">
                    <b className="text-amarelo">{i.quantidade}×</b> {p.nome} <span className="text-white/45">· {p.linha}</span>
                  </span>
                  <span className="shrink-0 tabular-nums text-white/70">{formatarReais(p.preco_centavos * i.quantidade)}</span>
                </div>
              );
            })}
            <button type="button" onClick={() => setTela("catalogo")} className="pt-1 text-sm font-semibold text-amarelo">
              Mudar sabores
            </button>
          </section>

          {!editando && <h2 className="mb-2 text-sm font-bold text-white/80">Sua loja</h2>}
          <div className={editando ? "hidden" : "mb-5 grid gap-3"}>
            <input className={campo} type="tel" inputMode="tel" autoComplete="tel" placeholder="WhatsApp com DDD *" required value={dados.whatsapp} onChange={(e) => setDados((d) => ({ ...d, whatsapp: mascaraWhatsapp(e.target.value) }))} />
            <input className={campo} placeholder="Nome da loja *" required value={dados.loja} onChange={muda("loja")} autoComplete="organization" />
            <input className={campo} placeholder={dizQuemRecebe ? "Nome de quem vai receber *" : "Seu nome"} required={dizQuemRecebe} value={dados.responsavel} onChange={muda("responsavel")} autoComplete="name" />
            {dizQuemRecebe && <p className="text-xs font-semibold text-amber-100">📞 Confira o telefone: o entregador vai entrar em contato por esse número.</p>}
            <input className="hidden" tabIndex={-1} autoComplete="off" value={armadilha} onChange={(e) => setArmadilha(e.target.value)} aria-hidden />
          </div>

          <h2 className="mb-2 text-sm font-bold text-white/80">Como você quer receber?</h2>
          <div className="mb-3 grid grid-cols-2 gap-2">
            {(["entrega", "retirada"] as const).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setTipo(t)}
                className={`min-h-12 rounded-xl font-bold ring-1 ${tipo === t ? "bg-amarelo text-roxo-escuro ring-amarelo" : "bg-white/[0.05] text-white/80 ring-white/15"}`}
              >
                {t === "entrega" ? "🚚 Entrega" : "🏪 Retirar"}
              </button>
            ))}
          </div>
          {!entrega && (
            <div className="mb-5 rounded-xl bg-white/[0.04] p-3 text-sm ring-1 ring-white/10">
              <div className="font-bold">📍 Retire na loja StarTop</div>
              <div className="text-white/70">{enderecoLoja}</div>
              <div className="mt-1 text-xs text-white/50">Horário {horario}, no dia que você escolher abaixo.</div>
              <a
                href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`StarTop ${enderecoLoja}`)}`}
                target="_blank"
                rel="noreferrer"
                className="mt-2 inline-block font-bold text-amarelo"
              >
                Abrir no Google Maps ›
              </a>
            </div>
          )}
          {entrega && editando && (
            <p className="mb-5 rounded-xl bg-white/[0.04] p-3 text-sm text-white/65 ring-1 ring-white/10">
              Entregamos no endereço do seu cadastro ({editando.loja}). Mudou de endereço?{" "}
              <a href={linkWhatsapp(whatsapp, `Olá! Quero mudar o endereço do pedido nº ${editando.numero}.`)} target="_blank" rel="noreferrer" className="font-bold text-emerald-300">
                Avise no WhatsApp
              </a>
              .
            </p>
          )}
          {entrega && !editando && (
            <div className="mb-5 grid grid-cols-6 gap-3">
              <input className={`${campo} col-span-3`} inputMode="numeric" placeholder="CEP" value={dados.cep} onChange={muda("cep")} onBlur={(e) => buscarCep(e.target.value)} autoComplete="postal-code" />
              <input className={`${campo} col-span-3`} placeholder="Bairro *" required value={dados.bairro} onChange={muda("bairro")} />
              <input className={`${campo} col-span-4`} placeholder="Rua *" required value={dados.logradouro} onChange={muda("logradouro")} autoComplete="address-line1" />
              <input className={`${campo} col-span-2`} placeholder="Nº *" required value={dados.numero} onChange={muda("numero")} />
              <input className={`${campo} col-span-6`} placeholder="Cidade" value={dados.cidade} onChange={muda("cidade")} autoComplete="address-level2" />
              {aviso && <p className="col-span-6 text-sm text-white/60">{aviso}</p>}
              {frete === "calculando" && <p className="col-span-6 text-sm text-white/60">Calculando a distância pelo mapa…</p>}
              {frete && frete !== "calculando" && (
                <div className="col-span-6 rounded-2xl bg-white/[0.05] p-3 text-sm ring-1 ring-white/15">
                  <div className="grid grid-cols-2 gap-2 text-center">
                    <div className="rounded-xl bg-black/20 px-2 py-2">
                      <span className="block text-xs text-white/55">📍 Distância</span>
                      <b className="text-xl">{String(frete.km).replace(".", ",")} km</b>
                    </div>
                    <div className="rounded-xl bg-black/20 px-2 py-2">
                      <span className="block text-xs text-white/55">🚚 Entrega</span>
                      <b className="text-xl text-amarelo">{taxaEntrega > 0 ? formatarReais(taxaEntrega) : "grátis"}</b>
                    </div>
                  </div>
                  <span className="mt-2 block text-center text-xs text-white/55">A taxa é pela distância da nossa loja até você.</span>
                  {frete.taxa_abaixo_centavos != null && frete.minimo != null && (
                    <span className={`mt-1 block ${taxaAbaixo != null ? "text-amber-200" : "text-white/70"}`}>
                      🛣️ Para essa distância: com {frete.minimo} caixas ou mais, a entrega fica <b>{formatarReais(frete.taxa_centavos)}</b>. Com menos caixas, a entrega é{" "}
                      <b>{formatarReais(frete.taxa_abaixo_centavos)}</b> (R$ 2 por km), porque a viagem é longa.
                    </span>
                  )}
                  {frete.minimo != null && (
                    <span className={`mt-1 block ${caixas < frete.minimo ? "text-amber-200" : "text-white/70"}`}>
                      📦 Pedido mínimo para essa distância: <b>{frete.minimo} {frete.minimo === 1 ? "caixa" : "caixas"}</b>
                      {caixas < frete.minimo ? ` (você tem ${caixas}). No 1º pedido a gente aceita menos: encaixamos na rota da sua região e a equipe te avisa o dia no WhatsApp.` : " ✓"}
                    </span>
                  )}
                  {frete.fora_do_raio && <span className="mt-1 block text-amber-200">Fora da nossa área de entrega: a equipe confirma no WhatsApp.</span>}
                </div>
              )}
            </div>
          )}

          {semData ? (
            <>
              <h2 className="mb-1 text-sm font-bold text-white/80">Dia da entrega: a combinar</h2>
              <p className="mb-5 rounded-xl bg-amarelo/10 p-3 text-xs text-amber-100 ring-1 ring-amarelo/30">🚚 {ROTA_SEMANAL.semData}</p>
            </>
          ) : (
            <>
              <h2 className="mb-1 text-sm font-bold text-white/80">{tipo === "entrega" ? "Qual dia você prefere?" : "Para quando?"}</h2>
              {tipo === "entrega" && <p className="mb-2 rounded-xl bg-amarelo/10 p-3 text-xs text-amber-100 ring-1 ring-amarelo/30">🚚 {ROTA_SEMANAL.antes}</p>}
              <p className="mb-2 text-xs text-white/55">Pedidos com 1 dia de antecedência, por causa da alta demanda.</p>
              <div className="mb-5 grid grid-cols-3 gap-2">
                {[dia1, dia2].map((d) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => {
                      setData(d);
                      setAvisoDia("");
                    }}
                    className={`min-h-12 rounded-xl text-sm font-bold ring-1 ${data === d ? "bg-amarelo text-roxo-escuro ring-amarelo" : "bg-white/[0.05] text-white/80 ring-white/15"}`}
                  >
                    {d === somarDias(hoje, 1) ? "Amanhã" : formatarData(d).slice(0, 5)}
                  </button>
                ))}
                <input
                  type="date"
                  min={editando && editando.data < somarDias(hoje, 1) ? editando.data : somarDias(hoje, 1)}
                  max={somarDias(hoje, 30)}
                  value={data}
                  onChange={(e) => {
                    const v = e.target.value;
                    if (!v) return;
                    const motivo = motivoSemEntrega(v);
                    if (motivo) {
                      setAvisoDia(`Não entregamos em ${formatarData(v).slice(0, 5)} (${motivo}). Escolha outro dia.`);
                      return;
                    }
                    setAvisoDia("");
                    setData(v);
                  }}
                  className={`min-h-12 rounded-xl border-0 px-2 text-center text-sm font-bold ring-1 ${data !== dia1 && data !== dia2 ? "bg-amarelo text-roxo-escuro ring-amarelo" : "bg-white/[0.05] text-white/80 ring-white/15"}`}
                  aria-label="Outro dia"
                />
              </div>
              <p className={`-mt-3 mb-5 text-xs ${avisoDia ? "text-amber-200" : "text-white/45"}`}>{avisoDia || "Não entregamos às segundas, nos feriados nem em 24 e 31/12."}</p>
            </>
          )}

          <h2 className="mb-1 text-sm font-bold text-white/80">Pagamento</h2>
          <p className="mb-2 text-xs text-white/55">💵 Pagamento no ato da {entrega ? "entrega" : "retirada"}. Escolha como vai pagar:</p>
          <div className="mb-5 grid grid-cols-3 gap-2">
            {PAGAMENTOS.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => setPagamento(p.id)}
                className={`min-h-12 rounded-xl text-sm font-bold ring-1 ${pagamento === p.id ? "bg-amarelo text-roxo-escuro ring-amarelo" : "bg-white/[0.05] text-white/80 ring-white/15"}`}
              >
                {p.nome}
              </button>
            ))}
          </div>

          <textarea className={`${campo} min-h-20 py-3`} placeholder={editando ? "O que mudou? (opcional)" : "Observação (opcional)"} value={obs} onChange={(e) => setObs(e.target.value)} maxLength={500} />

          <section className="mt-5 space-y-1 rounded-2xl bg-white/[0.04] p-4 text-sm ring-1 ring-white/10">
            <Linha rotulo="Produtos" valor={formatarReais(subtotal)} />
            {desconto > 0 && <Linha rotulo="Desconto por volume" valor={`− ${formatarReais(desconto)}`} cor="text-emerald-300" />}
            {desconto1 > 0 && <Linha rotulo="🎁 Desconto do 1º pedido" valor={`− ${formatarReais(desconto1)}`} cor="text-emerald-300" />}
            {acrescimo > 0 && <Linha rotulo={`Cartão (+${cartaoPct}%)`} valor={formatarReais(acrescimo)} />}
            {entrega &&
              (taxaEntrega > 0 ? (
                <Linha rotulo={`Entrega${frete && frete !== "calculando" ? ` (${String(frete.km).replace(".", ",")} km)` : ""}`} valor={formatarReais(taxaEntrega)} />
              ) : (
                <Linha rotulo="Entrega" valor="confirmamos no WhatsApp" cor="text-white/55" />
              ))}
            <div className="flex justify-between border-t border-white/10 pt-2 text-base font-extrabold">
              <span>Total estimado</span>
              <span className="tabular-nums text-amarelo">{formatarReais(total)}</span>
            </div>
          </section>

          {semDireito1 && (
            <p className="mt-3 rounded-xl bg-white/[0.05] p-3 text-xs text-white/70 ring-1 ring-white/10">
              O desconto de {formatarReais(PRIMEIRO_PEDIDO.desconto_centavos)} é só para o 1º pedido da loja, e já temos um pedido com este WhatsApp ou
              endereço. Obrigado por voltar! A promoção do açaí continua valendo. 💜
            </p>
          )}
          {entrega && !semDireito1 && desconto1 === 0 && caixas < PRIMEIRO_PEDIDO.minimo_caixas && direito1 !== false && (
            <p className="mt-3 rounded-xl bg-amarelo/10 p-3 text-xs font-semibold text-amarelo ring-1 ring-amarelo/30">
              🎁 1º pedido com {PRIMEIRO_PEDIDO.minimo_caixas} caixas ou mais ganha {formatarReais(PRIMEIRO_PEDIDO.desconto_centavos)} de desconto. Faltam{" "}
              {PRIMEIRO_PEDIDO.minimo_caixas - caixas}.
            </p>
          )}

          {precoRegiao && !editando && (
            <p className="mt-3 rounded-xl bg-white/[0.05] p-3 text-xs text-white/70 ring-1 ring-white/10">
              📍 Preços da tabela de {TABELAS_DE_PRECO[precoRegiao].nome}{TABELAS_DE_PRECO[precoRegiao].acima_de_km ? `, para entregas acima de ${TABELAS_DE_PRECO[precoRegiao].acima_de_km} km` : ""}.
            </p>
          )}

          {erro && <p className="mt-4 rounded-xl bg-red-500/15 p-3 text-sm font-semibold text-red-200 ring-1 ring-red-500/30">{erro}</p>}

          <div className="fixed inset-x-0 bottom-0 z-20 border-t border-white/10 bg-[#2a0725]/95 p-4 pb-[calc(env(safe-area-inset-bottom)+1rem)] backdrop-blur">
            <button
              disabled={enviando || escolhidos.length === 0 || (entrega && frete === "calculando")}
              className="mx-auto flex min-h-14 w-full max-w-2xl items-center justify-center rounded-2xl bg-gradient-to-br from-amarelo to-laranja text-lg font-extrabold text-roxo-escuro shadow-lg shadow-amarelo/20 disabled:opacity-50"
            >
              {enviando ? "Enviando…" : `${editando ? "Salvar alteração" : "Fazer pedido"} · ${formatarReais(total)}`}
            </button>
            <p className="mt-2 text-center text-xs text-white/45">
              Atendimento {horario}. Pagamento na entrega. O pedido só vale depois da nossa confirmação.
            </p>
          </div>
        </form>
      </div>
    );
  }

  // promoções por caixa (ex.: a menos no açaí 10 L a partir de 10 caixas): mostra o preço de verdade de cada linha
  const promos = regras.flatMap((r) => {
    if (!r.ativa || r.tipo !== "valor_por_caixa" || r.tamanho_litros == null) return [];
    const cobertos = itens.filter((i) => Number(i.tamanho_litros) === Number(r.tamanho_litros) && (r.linha_ids ?? []).includes(i.linha_id));
    if (!cobertos.length) return [];
    // linhas com o mesmo preço aparecem uma vez só (ex.: sorvete premium e creme americano)
    const linhas = new Map<number, { linha: string; de: number; por: number }>();
    for (const i of cobertos) if (!linhas.has(i.preco_centavos)) linhas.set(i.preco_centavos, { linha: i.linha, de: i.preco_centavos, por: i.preco_centavos - Math.round(Number(r.valor)) });
    const sorvete = cobertos.every((i) => i.categoria === "sorvete");
    return [{
      chave: r.nome,
      minimo: r.qtd_minima,
      litros: Number(r.tamanho_litros),
      linhas: [...linhas.values()].sort((x, y) => x.por - y.por),
      caixas: cobertos.reduce((n, i) => n + (qtd[i.id] ?? 0), 0),
      nome: sorvete ? "sorvete" : "açaí",
      foto: sorvete ? "/atacado/linha-sorvetes.jpg" : "/atacado/linha-acai.jpg",
    }];
  });

  return (
    <div>
      {cabecalho}
      <main className="mx-auto max-w-2xl px-4 pb-36 pt-4">
        {/* topo: marca + chamada */}
        <div className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-[#5a1650] via-[#3d0b36] to-[#24061f] p-4 ring-1 ring-amarelo/30">
          <div className="pointer-events-none absolute -right-16 -top-16 h-48 w-48 rounded-full bg-amarelo/20 blur-3xl" />
          <div className="relative flex items-center gap-3">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/pedir/logo-circulo.jpg" alt="StarTop Açaí" className="h-20 w-20 shrink-0 rounded-full shadow-lg shadow-black/40" />
            <h1 className="text-[1.45rem] font-extrabold leading-tight">
              Faça seu pedido de <span className="text-amarelo">açaí e sorvete</span>
            </h1>
          </div>
          <div className="relative mt-3 grid grid-cols-2 gap-2 text-xs font-bold">
            <span className="flex items-center gap-2 rounded-xl bg-black/30 px-3 py-2 ring-1 ring-white/10"><span className="text-lg">🚚</span> Peça com 1 dia de antecedência</span>
            <span className="flex items-center gap-2 rounded-xl bg-black/30 px-3 py-2 ring-1 ring-white/10"><span className="text-lg">💵</span> Pague na entrega</span>
          </div>
        </div>

        {/* região: quem é de lugar com tabela própria entra pelo cadastro e vê os preços dele */}
        {!editando && (abaRegiao || precoRegiao ? (
          <div className="mt-3 flex items-center justify-between gap-3 rounded-2xl bg-amarelo/10 p-3 text-sm ring-1 ring-amarelo/30">
            <span className="min-w-0">
              <b className="block text-amarelo">📍 {precoRegiao ? `Preços de ${TABELAS_DE_PRECO[precoRegiao].nome}` : "Preço normal da tabela"}</b>
              <span className="block text-xs text-white/70">
                {tipo === "retirada" ? "Retirada na loja, para quem é de " : "Entrega em "}{[dados.bairro, dados.cidade].filter(Boolean).join(", ")}
                {frete && frete !== "calculando" ? ` · ${String(frete.km).replace(".", ",")} km` : precoRegiao ? "" : " · a equipe confere a distância"}
              </span>
            </span>
            <button type="button" onClick={() => setTela(abaRegiao ? "cadastro" : "dados")} className="shrink-0 font-bold text-amarelo underline">
              Mudar
            </button>
          </div>
        ) : (
          <div className="mt-3 grid gap-2">
            {REGIOES_DE_PRECO.map((r) => (
              <a key={r} href={TABELAS_DE_PRECO[r].pagina} className="flex items-center justify-between gap-3 rounded-2xl bg-white/[0.06] p-3 text-sm ring-1 ring-amarelo/40">
                <span>
                  <b className="block">📍 {TABELAS_DE_PRECO[r].pergunta}</b>
                  <span className="block text-xs text-white/65">Entre por aqui para ver os preços da sua região</span>
                </span>
                <span className="text-xl text-amarelo">›</span>
              </a>
            ))}
          </div>
        ))}

        {/* vitrine que passa sozinha */}
        <div className="mt-3">
          <Carrossel
            slides={[
              <Slide key="verao" foto="/atacado/linha-sorvetes.jpg" etiqueta="☀️ Oferta de Verão · 1º pedido" cor="from-laranja/95">
                <b className="block text-2xl font-black leading-tight">{formatarReais(PRIMEIRO_PEDIDO.desconto_centavos)} OFF</b>
                <span className="block text-sm font-semibold">no seu 1º pedido com {PRIMEIRO_PEDIDO.minimo_caixas} caixas ou mais, com entrega</span>
                <span className="mt-1 block text-xs opacity-80">Soma com a promoção do açaí. Uma vez por loja.</span>
              </Slide>,
              ...promos.map((p) => (
                <Slide key={p.chave} foto={p.foto} etiqueta={`🔥 Promoção do ${p.nome}`} cor="from-[#3d0b36]/95">
                  <b className="block text-lg font-black leading-tight">
                    Leve {p.minimo} caixas de {p.nome} e pague <span className="text-amarelo">{formatarReais(p.linhas[0].de - p.linhas[0].por)} a menos</span> em cada
                  </b>
                  <span className="mt-1.5 flex flex-wrap gap-1.5 text-[11px]">
                    {p.linhas.map((l) => (
                      <span key={l.linha} className="rounded-lg bg-black/45 px-2 py-1 leading-tight">
                        {l.linha.replace(/^(Açaí|Sorvete) /, "")} <s className="opacity-60">{formatarReais(l.de)}</s> <b className="text-amarelo">{formatarReais(l.por)}</b>
                      </span>
                    ))}
                  </span>
                  <span className="mt-1 block text-[11px] opacity-80">Caixa de {p.litros} L · pode misturar sabores</span>
                </Slide>
              )),
              <Slide key="sorvete" foto="/catalogo/sabores/ferrero-rocher.jpg" etiqueta="🍨 Sorvetes premium" cor="from-[#24061f]/95">
                <b className="block text-xl font-black leading-tight">Ferrero, Ninho Trufado, Kinder, Pistache e muito mais</b>
                <button type="button" onClick={() => setAba("sorvete")} className="mt-2 rounded-full bg-amarelo px-4 py-1.5 text-sm font-extrabold text-roxo-escuro">Ver sorvetes ›</button>
              </Slide>,
              ...(!editando
                ? [
                    <Slide key="lucro" foto="/catalogo/sabores/acai-com-ninho.jpg" etiqueta="💰 Para a sua loja" cor="from-emerald-900/95">
                      <b className="block text-xl font-black leading-tight">Calcule os seus lucros com nossas caixas</b>
                      <a href="#calculadora" className="mt-2 inline-block rounded-full bg-white px-4 py-1.5 text-sm font-extrabold text-emerald-900">Calcular agora ›</a>
                    </Slide>,
                  ]
                : []),
            ]}
          />
        </div>

        {/* quanto falta para cada promoção */}
        {(promos.length > 0 || caixas > 0) && (
          <div className="mt-3 space-y-2 rounded-2xl bg-white/[0.05] p-3 text-xs ring-1 ring-white/10">
            {promos.map((p) => (
              <Progresso key={p.chave} rotulo={`Promoção do ${p.nome} (${p.litros} L)`} tem={p.caixas} meta={p.minimo} ok={`Desconto do ${p.nome} garantido ✓`} />
            ))}
            {!editando && (
              <Progresso rotulo="Oferta de Verão (1º pedido)" tem={caixas} meta={PRIMEIRO_PEDIDO.minimo_caixas} ok="Caixas suficientes: o desconto aparece no fim ✓" />
            )}
          </div>
        )}

        {!editando && <CalculadoraLucro itens={itens} />}

        {/* falar com gente da equipe */}
        <div className="mt-3 grid grid-cols-2 gap-2">
          <a
            href={linkWhatsapp(RESPONSAVEL_VENDAS.whatsapp, "Olá, Leslie! Vim pelo catálogo da StarTop e quero ajuda de um vendedor.")}
            target="_blank"
            rel="noreferrer"
            className="rounded-2xl bg-white/[0.06] p-3 ring-1 ring-white/10"
          >
            <span className="block text-xl">🧑‍💼</span>
            <b className="block text-sm leading-tight">Consulte um vendedor especialista</b>
            <span className="mt-0.5 block text-xs text-emerald-300">{RESPONSAVEL_VENDAS.nome} · WhatsApp ›</span>
          </a>
          <a
            href={linkWhatsapp(CHEFE_DE_ROTAS.whatsapp, "Olá, Silvino! Vim pelo catálogo da StarTop e tenho uma dúvida sobre a entrega.")}
            target="_blank"
            rel="noreferrer"
            className="rounded-2xl bg-white/[0.06] p-3 ring-1 ring-white/10"
          >
            <span className="block text-xl">🚚</span>
            <b className="block text-sm leading-tight">Fale com nossos entregadores</b>
            <span className="mt-0.5 block text-xs text-emerald-300">{CHEFE_DE_ROTAS.nome} · WhatsApp ›</span>
          </a>
          <p className="col-span-2 text-center text-[11px] text-white/45">Atendimento {HORARIO_EQUIPE}</p>
        </div>

        {editando && (
          <div className="mt-4 rounded-2xl bg-amarelo/15 p-3 text-sm ring-1 ring-amarelo/40">
            <b className="text-amarelo">✏️ Alterando o pedido nº {editando.numero}.</b> Mude as quantidades, tire ou ponha sabores e toque em
            “Ver pedido” para salvar.{" "}
            <Link href={`/pedir/p/${editando.codigo}`} className="font-bold underline">
              Cancelar alteração
            </Link>
          </div>
        )}

        {!editando && (
          <div className="mt-4">
            <InstalarApp publico="cliente" compacto />
          </div>
        )}

        {meus.length > 0 && !editando && (
          <div className="mt-4 flex gap-2 overflow-x-auto pb-1">
            {meus.map((m) => (
              <Link key={m.codigo} href={`/pedir/p/${m.codigo}`} className="shrink-0 rounded-full bg-white/[0.06] px-3 py-1.5 text-xs font-semibold text-white/80 ring-1 ring-white/15">
                📦 Pedido nº {m.numero} · {formatarData(new Date(m.em).toISOString().slice(0, 10)).slice(0, 5)}
              </Link>
            ))}
          </div>
        )}

        <div className="sticky top-[calc(61px+env(safe-area-inset-top))] z-10 -mx-4 mt-4 bg-[#3d0b36]/90 px-4 pb-3 pt-2 backdrop-blur">
          <input
            type="search"
            value={busca}
            onChange={(e) => setBusca(e.target.value)}
            placeholder="🔍 Buscar sabor (ex.: banana, ninho)"
            className={campo}
          />
          {!termo && (
            <div className="mt-2 flex gap-2">
              {abasComItens.map((a) => (
                <button
                  key={a.id}
                  onClick={() => setAba(a.id)}
                  className={`flex-1 rounded-full py-2 text-sm font-bold ring-1 ${aba === a.id ? "bg-amarelo text-roxo-escuro ring-amarelo" : "bg-white/[0.05] text-white/75 ring-white/15"}`}
                >
                  {a.icone} {a.nome}
                </button>
              ))}
            </div>
          )}
          {separarTamanho && (
            <div className="mt-2 grid grid-cols-2 gap-1 rounded-2xl bg-black/25 p-1 ring-1 ring-white/10">
              {tamanhosDaAba.map((t) => (
                <button
                  key={t}
                  onClick={() => setTamanho(t)}
                  className={`rounded-xl py-2 text-sm font-extrabold ${tamanhoAtivo === t ? "bg-white text-roxo-escuro" : "text-white/70"}`}
                >
                  📦 Caixa {t} litros
                </button>
              ))}
            </div>
          )}
        </div>

        {porLinha.length === 0 && <p className="py-10 text-center text-white/55">Nenhum sabor com esse nome.</p>}

        {porLinha.map(([linha, lista]) => (
          <section key={linha} className="mt-4">
            <h2 className="mb-2 text-xs font-bold uppercase tracking-wider text-amarelo/90">{linha}</h2>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {lista.map((p) => {
                const q = qtd[p.id] ?? 0;
                return (
                  <div key={p.id} className={`overflow-hidden rounded-3xl bg-gradient-to-b from-white/[0.09] to-white/[0.03] shadow-lg shadow-black/20 ring-1 ${q > 0 ? "ring-2 ring-amarelo" : "ring-white/10"}`}>
                    <button type="button" onClick={() => setAberto(p)} className="relative block aspect-square w-full bg-black/30" aria-label={`Ver ${p.nome}`}>
                      {p.foto ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={p.foto} alt={p.nome} loading="lazy" className="h-full w-full object-cover" />
                      ) : (
                        <span className="flex h-full items-center justify-center text-5xl">{p.linha.toLowerCase().includes("colher") ? "🥄" : "🥛"}</span>
                      )}
                      {p.tamanho_litros && (
                        <span className="absolute bottom-2 right-2 rounded-lg bg-white px-2 py-0.5 text-sm font-black text-roxo-escuro shadow">
                          {Number(p.tamanho_litros)} L
                        </span>
                      )}
                      {p.video && (
                        <span className="absolute bottom-2 left-2 flex items-center gap-1 rounded-full bg-black/75 px-2.5 py-1 text-xs font-bold">
                          ▶ Vídeo
                        </span>
                      )}
                      {q > 0 && (
                        <span className="absolute right-2 top-2 flex h-8 min-w-8 items-center justify-center rounded-full bg-amarelo px-2 text-sm font-extrabold text-roxo-escuro shadow">
                          {q}
                        </span>
                      )}
                    </button>
                    <div className="p-2.5">
                      <div className="line-clamp-2 min-h-[2.5rem] text-sm font-bold leading-tight" title={p.nome}>
                        {p.sabor}
                      </div>
                      <div className="mb-2 leading-tight">
                        <b className="block text-lg font-black text-amarelo">{formatarReais(p.preco_centavos)}</b>
                        <span className="text-[11px] text-white/55">{p.tamanho_litros ? `por caixa de ${p.tamanho_litros} L` : "por unidade"}</span>
                      </div>
                      {q === 0 ? (
                        <button onClick={() => mudar(p.id, 1)} className="min-h-10 w-full rounded-xl bg-amarelo text-sm font-extrabold text-roxo-escuro" aria-label={`Adicionar ${p.nome}`}>
                          + Pedir
                        </button>
                      ) : (
                        <div className="flex items-center justify-between rounded-xl bg-white/[0.06] ring-1 ring-white/15">
                          <button onClick={() => mudar(p.id, -1)} className="h-10 w-10 text-xl font-bold" aria-label={`Tirar ${p.nome}`}>
                            −
                          </button>
                          <span className="font-extrabold tabular-nums">{q}</span>
                          <button onClick={() => mudar(p.id, 1)} className="h-10 w-10 text-xl font-bold text-amarelo" aria-label={`Mais ${p.nome}`}>
                            +
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        ))}

        <p className="mt-8 text-center text-xs text-white/40">
          {configAtacado.marca} · Distribuidora Costa Verde · preços de atacado
        </p>
      </main>

      {aberto && (
        <div className="fixed inset-0 z-40 flex items-end justify-center bg-black/80 sm:items-center" onClick={() => setAberto(null)}>
          <div className="max-h-dvh w-full max-w-md overflow-y-auto rounded-t-3xl bg-[#2a0725] pb-6 ring-1 ring-white/10 sm:rounded-3xl" onClick={(e) => e.stopPropagation()}>
            <div className="relative bg-black">
              {embedInstagram(aberto.video) ? (
                <iframe
                  src={embedInstagram(aberto.video)!}
                  title={`Vídeo ${aberto.sabor}`}
                  className="h-[70dvh] w-full border-0 bg-white"
                  allow="autoplay; encrypted-media; picture-in-picture"
                  loading="lazy"
                />
              ) : aberto.video ? (
                <video src={aberto.video} poster={aberto.foto ?? undefined} autoPlay muted loop playsInline controls className="max-h-[65dvh] w-full object-contain" />
              ) : aberto.foto ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={aberto.foto} alt={aberto.nome} className="max-h-[65dvh] w-full object-contain" />
              ) : null}
              <button onClick={() => setAberto(null)} className="absolute right-3 top-3 h-10 w-10 rounded-full bg-black/70 text-xl" aria-label="Fechar">
                ✕
              </button>
            </div>
            <div className="px-5 pt-4">
              <div className="text-xs font-bold uppercase tracking-wider text-amarelo/90">{aberto.linha}</div>
              <div className="text-2xl font-extrabold">{aberto.sabor}</div>
              <div className="mb-4 text-white/65">
                {aberto.tamanho_litros ? `Caixa ${aberto.tamanho_litros} L · ` : ""}
                <b className="text-white">{formatarReais(aberto.preco_centavos)}</b>
              </div>
              <div className="flex items-center gap-3">
                <div className="flex items-center rounded-xl bg-white/[0.06] ring-1 ring-white/15">
                  <button onClick={() => mudar(aberto.id, -1)} className="h-12 w-12 text-2xl font-bold" aria-label="Tirar uma">−</button>
                  <span className="w-8 text-center text-lg font-extrabold tabular-nums">{qtd[aberto.id] ?? 0}</span>
                  <button onClick={() => mudar(aberto.id, 1)} className="h-12 w-12 text-2xl font-bold text-amarelo" aria-label="Mais uma">+</button>
                </div>
                <button onClick={() => { if (!qtd[aberto.id]) mudar(aberto.id, 1); setAberto(null); }} className="min-h-12 flex-1 rounded-xl bg-amarelo font-extrabold text-roxo-escuro">
                  {qtd[aberto.id] ? "Pronto" : "+ Pedir"}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      <a
        href="https://www.instagram.com/distribuidora_startopcostav/"
        target="_blank"
        rel="noreferrer"
        aria-label="Siga a StarTop no Instagram"
        className={`fixed right-4 z-30 flex h-14 w-14 items-center justify-center rounded-full bg-gradient-to-br from-[#feda75] via-[#d62976] to-[#4f5bd5] text-white shadow-lg shadow-black/40 ring-2 ring-white/70 transition-all ${escolhidos.length > 0 ? "bottom-[calc(env(safe-area-inset-bottom)+6.5rem)]" : "bottom-[calc(env(safe-area-inset-bottom)+1.25rem)]"}`}
      >
        <svg viewBox="0 0 24 24" className="h-7 w-7" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <rect x="3" y="3" width="18" height="18" rx="5" />
          <circle cx="12" cy="12" r="4" />
          <circle cx="17.5" cy="6.5" r="1" fill="currentColor" />
        </svg>
        <span className="absolute -top-2 right-full mr-1 hidden whitespace-nowrap rounded-full bg-black/80 px-2 py-0.5 text-[10px] font-bold sm:block">Siga no Insta</span>
      </a>

      {escolhidos.length > 0 && (
        <div className="fixed inset-x-0 bottom-0 z-20 border-t border-white/10 bg-[#2a0725]/95 p-4 pb-[calc(env(safe-area-inset-bottom)+1rem)] backdrop-blur">
          <button
            onClick={irParaDados}
            className="mx-auto flex min-h-14 w-full max-w-2xl items-center justify-between rounded-2xl bg-gradient-to-br from-amarelo to-laranja px-5 text-roxo-escuro shadow-lg shadow-amarelo/20"
          >
            <span className="text-left leading-tight">
              <span className="block text-sm font-extrabold">
                {caixas > 0 ? `${caixas} ${caixas === 1 ? "caixa" : "caixas"}` : `${unidades} ${unidades === 1 ? "item" : "itens"}`}
              </span>
              {desconto > 0 && <span className="block whitespace-nowrap text-xs font-bold text-emerald-900">−{formatarReais(desconto)}</span>}
            </span>
            <span className="whitespace-nowrap text-lg font-extrabold">Ver pedido · {formatarReais(subtotal - desconto)} ›</span>
          </button>
        </div>
      )}
    </div>
  );
}

function Slide({ foto, etiqueta, cor, children }: { foto: string; etiqueta: string; cor: string; children: React.ReactNode }) {
  return (
    <div className="relative h-52 overflow-hidden rounded-3xl ring-1 ring-white/15">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={foto} alt="" className="absolute inset-0 h-full w-full object-cover" />
      <div className={`absolute inset-0 bg-gradient-to-r ${cor} via-black/55 to-transparent`} />
      <div className="relative flex h-full w-[78%] flex-col justify-center p-4 text-white">
        <span className="mb-1 w-fit rounded-full bg-black/40 px-2.5 py-0.5 text-[11px] font-extrabold uppercase tracking-wide text-amarelo">{etiqueta}</span>
        {children}
      </div>
    </div>
  );
}

function Progresso({ rotulo, tem, meta, ok }: { rotulo: string; tem: number; meta: number; ok: string }) {
  const falta = Math.max(0, meta - tem);
  return (
    <div>
      <div className="mb-1 flex justify-between font-bold">
        <span className="text-white/80">{rotulo}</span>
        <span className={falta === 0 ? "text-emerald-300" : "text-amarelo"}>{falta === 0 ? ok : `${tem} de ${meta} · faltam ${falta}`}</span>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-black/30">
        <div className={`h-full rounded-full transition-all ${falta === 0 ? "bg-emerald-400" : "bg-amarelo"}`} style={{ width: `${Math.min(100, (tem / meta) * 100)}%` }} />
      </div>
    </div>
  );
}

function Linha({ rotulo, valor, cor = "" }: { rotulo: string; valor: string; cor?: string }) {
  return (
    <div className={`flex justify-between ${cor}`}>
      <span>{rotulo}</span>
      <span className="tabular-nums">{valor}</span>
    </div>
  );
}
