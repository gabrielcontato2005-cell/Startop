import Link from "next/link";
import { Abas, Aviso, Cartao, Etiqueta, Numero, Pagina, Vazio } from "@/components/ui";
import { lerConfig, NOME_CLIENTE_SQL, STATUS } from "@/lib/dados";
import { consultar } from "@/lib/db";
import { formatarReais } from "@/lib/regras/dinheiro";
import { motivoSemEntrega, proximoDiaComEntrega } from "@/lib/regras/funcionamento";
import { dataValida, formatarData, hojeSP, minutos, somarDias } from "@/lib/regras/horario";
import { cidadeParaMapa, ehRegiao, nomeRegiao, pontoNaRegiao, ORDEM_REGIOES, estimarRota, regiaoDoEndereco, REGIOES, rotasParaJuntar, type RegiaoRota } from "@/lib/regras/regioes";
import { horariosDeChegada, linkNavegar, linksGoogleMaps, ordenarParadas, trechosEstimados, type Ponto, type Trecho } from "@/lib/regras/rota-dia";
import { formatarWhatsapp, linkWhatsapp } from "@/lib/regras/telefone";
import { localizarEndereco, textoEndereco, trechosPelaRua, type Endereco } from "@/lib/rota";
import { resumoDaRota, rotasJuntando, rotasMontadas } from "@/lib/rotas-regiao";
import { exigirUsuario } from "@/lib/sessao";
import { BotaoAvancar } from "../pedidos/botoes-status";
import { marcarDegustacaoFeita } from "./acoes";
import { EntregarReceber } from "./entregar";
import { MapaRota, type ParadaMapa } from "./mapa";

export const metadata = { title: "Rotas do dia" };
// achar endereços novos no mapa gratuito leva ~1 s cada
export const maxDuration = 60;

const MINUTOS_POR_PARADA = { entrega: 10, degustacao: 30 };
const PAGAMENTO: Record<string, string> = { pix: "Pix", dinheiro: "Dinheiro", cartao_credito: "Cartão" };

type Parada = {
  chave: string;
  tipo: "entrega" | "degustacao";
  id: string;
  titulo: string;
  endereco: string;
  cidade: string | null;
  bairro: string | null;
  whatsapp: string | null;
  ponto: Ponto | null;
  regiao: RegiaoRota;
  /** para achar no mapa quem ainda não tem ponto */
  busca: { tabela: "clientes" | "degustacoes"; id: string; endereco: Endereco } | null;
  feita: boolean;
  hora: string | null;
  // entrega
  numero?: number;
  status?: string;
  caixas?: number;
  itens?: string;
  receber_centavos?: number;
  total_centavos?: number;
  /** null para quem não é dono e nos pedidos que não são venda (falta confirmar, loja própria) */
  lucro_centavos?: number | null;
  venda?: boolean;
  pago?: boolean;
  fiado?: boolean;
  minimo?: number | null;
  forma?: string;
  observacoes?: string | null;
  // degustação
  periodo?: string;
  status_degustacao?: string;
};

type PedidoRota = {
  id: string;
  numero: number;
  status: string;
  nome: string;
  whatsapp: string | null;
  cliente_id: string;
  logradouro: string | null;
  numero_end: string | null;
  complemento: string | null;
  bairro: string | null;
  cidade: string | null;
  uf: string | null;
  cep: string | null;
  lat: number | null;
  lng: number | null;
  hora: string | null;
  total_caixas: number;
  itens: string;
  receber: number;
  total: number;
  lucro: number;
  venda: boolean;
  pago: boolean;
  fiado: boolean;
  minimo: number | null;
  forma_pagamento: string;
  observacoes: string | null;
};

type DegustacaoRota = {
  id: string;
  nome: string | null;
  loja: string | null;
  whatsapp: string;
  endereco: string | null;
  cidade: string | null;
  periodo: string;
  status: string;
  observacoes: string | null;
  lat: number | null;
  lng: number | null;
};

const MAX_BUSCAS = 8;

async function lerParadas(data: string, tipo: string, dono: boolean): Promise<Parada[]> {
  const [pedidos, degustacoes] = await Promise.all([
    tipo === "degustacoes"
      ? Promise.resolve([] as PedidoRota[])
      : consultar<PedidoRota>(
          `select p.id, p.numero, p.status, ${NOME_CLIENTE_SQL} as nome, c.whatsapp, c.id as cliente_id, c.logradouro, c.numero as numero_end, c.complemento,
                  c.bairro, c.cidade, c.uf, c.cep, c.lat::float8 as lat, c.lng::float8 as lng, to_char(p.hora_agendada, 'HH24:MI') as hora, p.total_caixas,
                  (select string_agg(i.quantidade || '× ' || vp.nome, ', ' order by vp.linha_ordem, vp.sabor) from itens_pedido i join v_produtos vp on vp.id = i.produto_id where i.pedido_id = p.id) as itens,
                  greatest(p.total_centavos - p.pago_centavos, 0) as receber,
                  p.total_centavos as total, p.lucro_centavos as lucro, p.status_pagamento = 'pago' as pago, p.fiado, p.pedido_minimo_usado as minimo,
                  p.status <> 'novo' and not p.a_preco_de_custo as venda,
                  p.forma_pagamento, p.observacoes
             from pedidos p join clientes c on c.id = p.cliente_id
            where p.data_agendada = $1 and p.tipo = 'entrega' and p.status <> 'cancelado'
            order by p.hora_agendada nulls last, p.numero`,
          [data],
        ),
    tipo === "entregas"
      ? Promise.resolve([] as DegustacaoRota[])
      : consultar<DegustacaoRota>(
          `select id, nome, loja, whatsapp, endereco, cidade, periodo, status, observacoes, lat::float8 as lat, lng::float8 as lng
             from degustacoes where data = $1 and status in ('confirmada', 'feita') order by periodo`,
          [data],
        ),
  ]);

  const paradas: Parada[] = [];
  for (const p of pedidos) {
    const guardado: Ponto | null = p.lat != null && p.lng != null ? { lat: p.lat, lng: p.lng } : null;
    const regiao = regiaoDoEndereco(p, guardado) ?? "outras";
    // ponto em outra cidade (rua com o mesmo nome) estragaria a rota: melhor pedir para conferir o endereço
    const ponto = guardado && pontoNaRegiao(guardado, regiao) ? guardado : null;
    const end = { logradouro: p.logradouro ?? "", numero: p.numero_end ?? "", bairro: p.bairro ?? "", cidade: cidadeParaMapa(p.cidade, regiao), uf: p.uf ?? "RJ", cep: p.cep ?? "" };
    paradas.push({
      chave: `p-${p.id}`,
      tipo: "entrega",
      id: p.id,
      titulo: p.nome,
      endereco: [textoEndereco({ logradouro: p.logradouro ?? "", numero: p.numero_end ?? "", bairro: p.bairro ?? "" }).replace(/, Brasil$/, ""), p.complemento].filter(Boolean).join(" · "),
      cidade: p.cidade,
      bairro: p.bairro,
      whatsapp: p.whatsapp,
      ponto,
      regiao,
      busca: !guardado && (p.logradouro || p.bairro || p.cep) ? { tabela: "clientes", id: p.cliente_id, endereco: end } : null,
      feita: p.status === "entregue",
      hora: p.hora,
      numero: p.numero,
      status: p.status,
      caixas: p.total_caixas,
      itens: p.itens,
      receber_centavos: p.receber,
      total_centavos: p.total,
      lucro_centavos: dono && p.venda ? p.lucro : null,
      venda: p.venda,
      pago: p.pago,
      fiado: p.fiado,
      minimo: p.minimo,
      forma: p.forma_pagamento,
      observacoes: p.observacoes,
    });
  }
  for (const d of degustacoes) {
    const guardado: Ponto | null = d.lat != null && d.lng != null ? { lat: d.lat, lng: d.lng } : null;
    // na degustação o bairro vem dentro do endereço que o robô anotou
    const regiao = regiaoDoEndereco({ cidade: d.cidade, bairro: d.endereco }, guardado) ?? "outras";
    const ponto = guardado && pontoNaRegiao(guardado, regiao) ? guardado : null;
    paradas.push({
      chave: `d-${d.id}`,
      tipo: "degustacao",
      id: d.id,
      titulo: [d.nome, d.loja].filter(Boolean).join(" · ") || formatarWhatsapp(d.whatsapp),
      endereco: d.endereco ?? "",
      cidade: d.cidade,
      bairro: null,
      whatsapp: d.whatsapp,
      ponto,
      regiao,
      busca: !guardado && (d.endereco || d.cidade) ? { tabela: "degustacoes", id: d.id, endereco: { logradouro: d.endereco ?? "", cidade: cidadeParaMapa(d.cidade, regiao), uf: "RJ" } } : null,
      feita: d.status === "feita",
      hora: d.periodo === "manha" ? "manhã" : "tarde",
      periodo: d.periodo,
      status_degustacao: d.status,
      observacoes: d.observacoes,
    });
  }
  return paradas;
}

/** Acha no mapa as paradas que ainda não têm ponto e guarda. Devolve quantas ficaram para a próxima vez. */
async function localizarParadas(paradas: Parada[]): Promise<number> {
  const achados = new Map<string, Ponto | null>(); // mesmo cliente com 2 pedidos: busca uma vez só
  let pendentes = 0;
  for (const p of paradas) {
    if (p.ponto || !p.busca) continue;
    const { tabela, id, endereco } = p.busca;
    if (!achados.has(id)) {
      if (achados.size >= MAX_BUSCAS) {
        pendentes++;
        continue;
      }
      const achado = await localizarEndereco(endereco);
      const ponto = achado && pontoNaRegiao(achado, p.regiao) ? achado : null;
      achados.set(id, ponto);
      if (ponto) await consultar(`update ${tabela} set lat = $2, lng = $3 where id = $1`, [id, ponto.lat, ponto.lng]);
    }
    p.ponto = achados.get(id) ?? null;
  }
  return pendentes;
}

type Atrasada = { id: string; numero: number; nome: string; data: string; status: string; total: number };

/** Entregas de dias passados que ninguém deu baixa: seguram estoque e, se não foram confirmadas, são venda parada. */
async function lerAtrasadas(hoje: string) {
  return consultar<Atrasada>(
    `select p.id, p.numero, ${NOME_CLIENTE_SQL} as nome, p.data_agendada as data, p.status, p.total_centavos as total
       from pedidos p join clientes c on c.id = p.cliente_id
      where p.tipo = 'entrega' and p.data_agendada < $1 and p.status not in ('entregue', 'cancelado')
      order by p.status = 'novo' desc, p.data_agendada desc`,
    [hoje],
  );
}

/** Antes desta hora não adianta chegar: hora marcada do pedido, ou o começo da tarde na degustação da tarde. */
const horaCombinada = (p: Parada) => (p.tipo === "entrega" ? p.hora : p.periodo === "tarde" ? "14:00" : "09:00");

const minutosParados = (paradas: Parada[]) => paradas.reduce((s, p) => s + MINUTOS_POR_PARADA[p.tipo], 0);
const centroDe = (r: RegiaoRota) => REGIOES.find((x) => x.id === r)?.centro ?? null;

/** Conta do dia. Vendido e lucro só com pedido confirmado, igual à tela de Relatórios; lucro só do que já foi pago. */
function contaDaRota(paradas: Parada[]) {
  const entregas = paradas.filter((p) => p.tipo === "entrega");
  const vendas = entregas.filter((p) => p.venda);
  const soma = (l: Parada[], v: (p: Parada) => number | null | undefined) => l.reduce((s, p) => s + (v(p) ?? 0), 0);
  return {
    entregas: entregas.length,
    degustacoes: paradas.length - entregas.length,
    feitas: paradas.filter((p) => p.feita).length,
    caixas: soma(entregas, (p) => p.caixas),
    vendido: soma(vendas, (p) => p.total_centavos),
    receber: soma(vendas, (p) => p.receber_centavos),
    lucro: soma(vendas.filter((p) => p.pago), (p) => p.lucro_centavos),
    lucroReceber: soma(vendas.filter((p) => !p.pago), (p) => p.lucro_centavos),
    aConfirmar: entregas.filter((p) => p.status === "novo").length,
    valorAConfirmar: soma(entregas.filter((p) => p.status === "novo"), (p) => p.total_centavos),
  };
}

const km = (n: number) => `${n.toLocaleString("pt-BR", { maximumFractionDigits: 1 })} km`;
const tempo = (min: number) => (min >= 60 ? `${Math.floor(min / 60)} h ${String(Math.round(min % 60)).padStart(2, "0")}` : `${Math.round(min)} min`);

export default async function Rotas({ searchParams }: PageProps<"/rotas">) {
  const u = await exigirUsuario();
  const dono = u.perfil === "dono";
  const sp = await searchParams;
  const hoje = hojeSP();
  const data = dataValida(sp.data) ? sp.data : hoje;
  const tipo = sp.tipo === "entregas" || sp.tipo === "degustacoes" ? sp.tipo : "juntos";
  const saida = typeof sp.saida === "string" && /^\d{2}:\d{2}$/.test(sp.saida) ? sp.saida : "08:00";
  const voltar = sp.voltar !== "nao";

  const cfg = await lerConfig();
  const origem: Ponto | null =
    cfg.fabrica_lat != null && cfg.fabrica_lng != null
      ? { lat: Number(cfg.fabrica_lat), lng: Number(cfg.fabrica_lng) }
      : await localizarEndereco({ logradouro: cfg.fabrica_endereco, cidade: "Itaguaí", uf: "RJ", cep: cfg.fabrica_cep ?? "" });

  const [todas, atrasadas, montadas, juntando] = await Promise.all([lerParadas(data, tipo, dono), lerAtrasadas(hoje), rotasMontadas(hoje, somarDias(hoje, 14)), rotasJuntando()]);
  const diasMontados = [...new Set(montadas.map((r) => r.data))];
  // cada região é uma rota; ?regiao=mangaratiba,angra junta duas no mesmo dia
  const comParada = ORDEM_REGIOES.filter((r) => todas.some((p) => p.regiao === r));
  const pedidas = typeof sp.regiao === "string" ? sp.regiao.split(",").filter(ehRegiao) : [];
  const abertasNaTela = comParada.filter((r) => pedidas.includes(r));
  const regioes = abertasNaTela.length ? abertasNaTela : comParada.length === 1 ? comParada : [];
  const paradas = todas.filter((p) => regioes.includes(p.regiao));
  const buscasPendentes = await localizarParadas(paradas);
  const noMapa = paradas.filter((p) => p.ponto);
  const semPonto = paradas.filter((p) => !p.ponto && !p.feita);
  const abertas = noMapa.filter((p) => !p.feita);
  const feitas = paradas.filter((p) => p.feita);

  // degustação da manhã antes da tarde; pedidos com hora marcada só vão para o começo se não der tempo pelo caminho mais curto
  const fixas = abertas
    .map((p, i) => ({ p, i }))
    .filter(({ p }) => p.tipo === "entrega" && p.hora)
    .sort((a, b) => (a.p.hora! < b.p.hora! ? -1 : 1))
    .map(({ i }) => i);
  const manha = abertas.filter((p) => !(p.tipo === "degustacao" && p.periodo === "tarde"));
  const tarde = abertas.filter((p) => p.tipo === "degustacao" && p.periodo === "tarde");
  const montar = (comHoraNoInicio: boolean): Parada[] => {
    if (!origem) return [];
    const fixasManha = comHoraNoInicio ? fixas.map((i) => manha.indexOf(abertas[i])).filter((i) => i >= 0) : [];
    let r = ordenarParadas(origem, manha.map((p) => p.ponto!), tarde.length === 0 && voltar, fixasManha).map((i) => manha[i]);
    if (tarde.length) {
      const inicioTarde = r.at(-1)?.ponto ?? origem;
      r = [...r, ...ordenarParadas(inicioTarde, tarde.map((p) => p.ponto!), false).map((i) => tarde[i])];
    }
    return r;
  };
  // primeiro o caminho mais curto; se algum pedido com hora marcada chegar atrasado, ele passa para o começo
  let ordem = montar(false);
  if (origem && fixas.length) {
    const previstos = horariosDeChegada(saida, trechosEstimados(origem, ordem.map((p) => p.ponto!), false), ordem.map((p) => MINUTOS_POR_PARADA[p.tipo]));
    if (ordem.some((p, i) => p.tipo === "entrega" && p.hora && previstos[i] > p.hora)) ordem = montar(true);
  }

  const pontosRota = origem ? [origem, ...ordem.map((p) => p.ponto!), ...(voltar && ordem.length ? [origem] : [])] : [];
  const pelaRua = origem && ordem.length ? await trechosPelaRua(pontosRota) : null;
  const trechos: Trecho[] = pelaRua?.trechos ?? (origem ? trechosEstimados(origem, ordem.map((p) => p.ponto!), voltar) : []);
  const horarios = horariosDeChegada(saida, trechos, ordem.map((p) => MINUTOS_POR_PARADA[p.tipo]), ordem.map(horaCombinada));
  const kmTotal = trechos.reduce((s, t) => s + t.km, 0);
  const minDirigindo = trechos.reduce((s, t) => s + t.minutos, 0);
  // da saída até a volta, contando a espera por hora combinada
  const minTotal = ordem.length
    ? minutos(horarios.at(-1)!) - minutos(saida) + MINUTOS_POR_PARADA[ordem.at(-1)!.tipo] + trechos.slice(ordem.length).reduce((s, t) => s + t.minutos, 0)
    : 0;
  const entregas = paradas.filter((p) => p.tipo === "entrega");
  const caixas = entregas.filter((p) => !p.feita).reduce((s, p) => s + (p.caixas ?? 0), 0);
  const porForma = new Map<string, number>();
  entregas.filter((p) => !p.feita && p.status !== "novo" && (p.receber_centavos ?? 0) > 0).forEach((p) => porForma.set(p.forma!, (porForma.get(p.forma!) ?? 0) + p.receber_centavos!));
  const cobrar = [...porForma.values()].reduce((s, v) => s + v, 0);
  const cidades = [...new Set(ordem.map((p) => p.cidade).filter(Boolean))];
  const links = origem ? linksGoogleMaps(origem, ordem.map((p) => p.ponto!), voltar) : [];

  const numeroDe = new Map(ordem.map((p, i) => [p.chave, i + 1]));
  const marcadores: ParadaMapa[] = [
    ...ordem.map((p, i) => ({ lat: p.ponto!.lat, lng: p.ponto!.lng, numero: i + 1, titulo: p.titulo, tipo: p.tipo, feita: false, proxima: i === 0 })),
    ...feitas.filter((p) => p.ponto).map((p, i) => ({ lat: p.ponto!.lat, lng: p.ponto!.lng, numero: ordem.length + i + 1, titulo: p.titulo, tipo: p.tipo, feita: true, proxima: false })),
  ];

  const q = (mudar: Record<string, string>) => `/rotas?${new URLSearchParams({ data, tipo, saida, ...(voltar ? {} : { voltar: "nao" }), ...(pedidas.length ? { regiao: pedidas.join(",") } : {}), ...mudar })}`;
  const rota = (r: RegiaoRota[]) => q({ regiao: r.join(",") });

  const grupos = comParada.map((r) => {
    const lista = todas.filter((p) => p.regiao === r);
    const faltam = lista.filter((p) => !p.feita);
    // sem ponto ainda: usa o centro da região para a estimativa
    const pontos = faltam.map((p) => p.ponto ?? centroDe(r)).filter((p): p is Ponto => p != null);
    return { regiao: r, lista, pontos, minutosParado: minutosParados(faltam), conta: contaDaRota(lista) };
  });
  const expediente = minutos(cfg.horario_fechamento) - minutos(saida);
  const fechado = motivoSemEntrega(data);
  const juncoes = origem && !fechado ? rotasParaJuntar(origem, grupos, expediente) : [];
  const conta = contaDaRota(paradas);
  const dias = [
    { valor: somarDias(hoje, -1), rotulo: "Ontem" },
    { valor: hoje, rotulo: "Hoje" },
    { valor: somarDias(hoje, 1), rotulo: "Amanhã" },
    { valor: somarDias(hoje, 2), rotulo: formatarData(somarDias(hoje, 2)).slice(0, 5) },
  ];

  return (
    <Pagina titulo="Rotas do dia" voltar="/mais">
      <Abas itens={dias.map((d) => ({ ...d, rotulo: motivoSemEntrega(d.valor) ? `${d.rotulo} · fechado` : d.rotulo, href: q({ data: d.valor }) }))} ativo={data} />
      <form action="/rotas" className="mb-4 flex items-center gap-2 text-sm">
        <input type="hidden" name="tipo" value={tipo} />
        <input type="hidden" name="saida" value={saida} />
        <input type="date" name="data" defaultValue={data} aria-label="Outro dia" className="min-h-10 rounded-xl border border-white/15 bg-white/[0.06] px-3" />
        <button className="min-h-10 rounded-xl px-3 font-medium text-violet-200 ring-1 ring-violet-400/40">Ver este dia</button>
      </form>
      <Abas
        itens={[
          { valor: "juntos", rotulo: "🚚 + 🍨 Tudo", href: q({ tipo: "juntos" }) },
          { valor: "entregas", rotulo: "🚚 Entregas", href: q({ tipo: "entregas" }) },
          { valor: "degustacoes", rotulo: "🍨 Degustações", href: q({ tipo: "degustacoes" }) },
        ]}
        ativo={tipo}
      />

      <details open className="mb-4 rounded-2xl bg-white/[0.04] p-4 ring-1 ring-white/10">
        <summary className="cursor-pointer font-bold">📦 Juntando caixas para a rota sair</summary>
        <div className="mt-3 space-y-3 text-sm">
          {juntando.map((r) => (
            <div key={r.lugar}>
              <div className="flex justify-between gap-3">
                <span className="font-semibold">{r.nome}</span>
                <span className={`whitespace-nowrap tabular-nums ${r.caixas >= r.minimo ? "font-bold text-emerald-300" : "text-white/70"}`}>
                  {r.caixas >= r.minimo ? "✅ Já dá para entregar · " : ""}
                  {r.caixas} de {r.minimo}
                </span>
              </div>
              <div className="mt-1 h-2 overflow-hidden rounded-full bg-black/40">
                <div className={`h-full rounded-full ${r.caixas >= r.minimo ? "bg-emerald-400" : "bg-amarelo"}`} style={{ width: `${Math.min(100, (r.caixas / r.minimo) * 100)}%` }} />
              </div>
            </div>
          ))}
          <p className="text-xs text-white/50">Não entram os pedidos confirmados com dia que já passou: dê baixa ou remarque.</p>
        </div>
      </details>

      {diasMontados.length > 0 && (
        <details open className="mb-4 rounded-2xl bg-white/[0.04] p-4 ring-1 ring-white/10">
          <summary className="cursor-pointer font-bold">🗓️ Rotas montadas com os pedidos que entraram</summary>
          <div className="mt-2 divide-y divide-white/5 text-sm">
            {diasMontados.map((d) => (
              <div key={d} className="py-2">
                <div className="font-semibold text-amarelo">
                  {d === hoje ? "Hoje" : d === somarDias(hoje, 1) ? "Amanhã" : ""} {formatarData(d).slice(0, 5)}
                  {motivoSemEntrega(d) && <span className="text-orange-200"> · sem entrega ({motivoSemEntrega(d)}): remarque</span>}
                </div>
                {montadas
                  .filter((r) => r.data === d)
                  .map((r) => (
                    <Link key={r.regiao} href={`/rotas?${new URLSearchParams({ data: d, tipo: "juntos", regiao: r.regiao })}`} className="flex justify-between gap-3 py-1.5">
                      <span className="min-w-0">
                        {resumoDaRota(r)}
                        {r.bairros.length > 0 && <span className="block truncate text-white/50">{r.bairros.join(", ")}</span>}
                      </span>
                      <span className="whitespace-nowrap text-white/60">{formatarReais(r.total)} →</span>
                    </Link>
                  ))}
              </div>
            ))}
          </div>
        </details>
      )}

      {comParada.length > 1 && (
        <Abas
          itens={[
            { valor: "", rotulo: "Todas as rotas", href: q({ regiao: "" }) },
            ...grupos.map((g) => ({ valor: g.regiao, rotulo: `${nomeRegiao(g.regiao)} (${g.lista.length})`, href: rota([g.regiao]) })),
            ...(regioes.length > 1 ? [{ valor: regioes.join(","), rotulo: `🔗 ${regioes.map(nomeRegiao).join(" + ")}`, href: rota(regioes) }] : []),
          ]}
          ativo={regioes.join(",")}
        />
      )}

      {fechado && (
        <div className="mb-3">
          <Aviso tipo={todas.some((p) => !p.feita) ? "erro" : "info"}>
            Sem entrega em {formatarData(data)} ({fechado}).
            {todas.some((p) => !p.feita) &&
              ` Tem ${todas.filter((p) => !p.feita).length} parada(s) marcada(s) neste dia: combine com o cliente e remarque para ${formatarData(proximoDiaComEntrega(data)).slice(0, 5)} em diante.`}
          </Aviso>
        </div>
      )}

      {todas.length === 0 ? (
        <Vazio>
          Nenhuma {tipo === "degustacoes" ? "degustação" : tipo === "entregas" ? "entrega" : "entrega nem degustação"} em {formatarData(data)}.
        </Vazio>
      ) : regioes.length === 0 ? (
        <div className="space-y-3">
          {grupos.map((g) => (
            <CartaoRegiao
              key={g.regiao}
              regiao={g.regiao}
              conta={g.conta}
              estimativa={origem && g.pontos.length ? estimarRota(origem, g.pontos, g.minutosParado) : null}
              bairros={[...new Set(g.lista.map((p) => p.bairro).filter((b): b is string => !!b))]}
              href={rota([g.regiao])}
              dono={dono}
            />
          ))}
          {juncoes.length > 0 && (
            <Cartao className="space-y-2">
              <h2 className="font-bold">🔗 Dá para juntar no mesmo dia</h2>
              {juncoes.map((j) => (
                <Link key={j.regioes.join()} href={rota(j.regioes)} className="flex items-center justify-between gap-3 rounded-xl bg-white/5 px-3 py-2.5 text-sm ring-1 ring-white/10">
                  <span>
                    <b>{j.regioes.map(nomeRegiao).join(" + ")}</b>
                    <span className="block text-white/55">
                      ~{km(Math.round(j.km))} em vez de {km(Math.round(j.kmSeparadas))} · {tempo(j.minutos)} no total
                    </span>
                  </span>
                  <span className="whitespace-nowrap font-semibold text-amarelo">Ver rota →</span>
                </Link>
              ))}
              <p className="text-xs text-white/45">
                Conta com saída às {saida} e volta até {cfg.horario_fechamento}.
              </p>
            </Cartao>
          )}
        </div>
      ) : (
        <>
          <h2 className="mb-2 text-lg font-extrabold">Rota de {regioes.map(nomeRegiao).join(" + ")}</h2>
          <div className="mb-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
            <Numero rotulo="Paradas" valor={`${ordem.length + semPonto.length}${feitas.length ? ` + ${feitas.length} ✓` : ""}`} detalhe={cidades.join(", ") || undefined} destaque />
            <Numero rotulo={pelaRua ? "Km pela rua" : "Km (estimado)"} valor={km(kmTotal)} detalhe={semPonto.length ? `sem contar ${semPonto.length} fora do mapa` : voltar ? "ida e volta" : "só ida"} />
            <Numero rotulo="Tempo total" valor={tempo(minTotal)} detalhe={`${tempo(minDirigindo)} dirigindo`} />
            <Numero rotulo="Caixas a entregar" valor={caixas} detalhe={cobrar ? `${formatarReais(cobrar)} a cobrar` : undefined} />
          </div>
          {porForma.size > 0 && (
            <Cartao className="mb-3 text-sm">
              <span className="text-white/55">Cobrar na entrega: </span>
              {[...porForma].map(([f, v]) => `${PAGAMENTO[f] ?? f} ${formatarReais(v)}`).join(" · ")}
              {porForma.get("dinheiro") ? <span className="text-amarelo"> · leve troco</span> : null}
            </Cartao>
          )}

          {conta.entregas > 0 && <FechamentoRota conta={conta} dono={dono} />}

          {origem ? (
            <div className="mb-3">
              <MapaRota origem={origem} paradas={marcadores} desenho={pelaRua?.desenho ?? []} />
            </div>
          ) : (
            <div className="mb-3">
              <Aviso tipo="alerta">Não achei o endereço da loja no mapa. Confira em Configurações.</Aviso>
            </div>
          )}

          <Cartao className="mb-3 space-y-2">
            {links.map((l, i) => (
              <a key={l} href={l} target="_blank" rel="noopener" className="flex min-h-12 items-center justify-center rounded-xl bg-green-600 px-4 font-bold text-white">
                🧭 Abrir rota {links.length > 1 ? `(parte ${i + 1} de ${links.length}) ` : ""}no Google Maps
              </a>
            ))}
            <form className="flex flex-wrap items-end gap-2 text-sm" action="/rotas">
              <input type="hidden" name="data" value={data} />
              <input type="hidden" name="tipo" value={tipo} />
              <input type="hidden" name="regiao" value={regioes.join(",")} />
              <label>
                <span className="block text-white/55">Saída</span>
                <input type="time" name="saida" defaultValue={saida} className="min-h-10 rounded-xl border border-white/15 bg-white/[0.06] px-2" />
              </label>
              <label className="flex min-h-10 items-center gap-2">
                <input type="checkbox" name="voltar" value="nao" defaultChecked={!voltar} className="h-5 w-5" />
                Não voltar para a loja no fim
              </label>
              <button className="min-h-10 rounded-xl px-3 font-medium text-violet-200 ring-1 ring-violet-400/40">Recalcular</button>
            </form>
            {!pelaRua && ordem.length > 0 && <p className="text-xs text-white/45">Mapa de rotas fora do ar: km e horários estimados pela distância em linha reta.</p>}
          </Cartao>

          {buscasPendentes > 0 && (
            <div className="mb-3">
              <Aviso tipo="info">Ainda localizando {buscasPendentes} endereço(s) no mapa. Recarregue a página em instantes.</Aviso>
            </div>
          )}

          <div className="space-y-3">
            {ordem.map((p, i) => (
              <CartaoParada key={p.chave} p={p} numero={i + 1} chegada={horarios[i]} proxima={i === 0} trecho={trechos[i]} />
            ))}
          </div>

          {semPonto.length > 0 && (
            <section className="mt-5">
              <h2 className="mb-2 text-sm font-bold text-white/80">Sem endereço no mapa ({semPonto.length})</h2>
                <p className="mb-2 text-sm text-white/55">Não entram na ordem nem no km da rota. Complete rua, número, bairro e cidade no cadastro do cliente.</p>
              <div className="space-y-3">
                {semPonto.map((p) => (
                  <CartaoParada key={p.chave} p={p} />
                ))}
              </div>
            </section>
          )}

          {feitas.length > 0 && (
            <section className="mt-5">
              <h2 className="mb-2 text-sm font-bold text-white/80">Concluídas ({feitas.length})</h2>
              <div className="space-y-2 opacity-60">
                {feitas.map((p) => (
                  <CartaoParada key={p.chave} p={p} numero={numeroDe.get(p.chave)} />
                ))}
              </div>
            </section>
          )}
        </>
      )}

      {atrasadas.length > 0 && (
        <details className="mt-5 rounded-2xl bg-orange-400/10 p-4 ring-1 ring-orange-400/30">
          <summary className="cursor-pointer font-bold text-orange-200">
            ⚠️ {atrasadas.length === 1 ? "1 entrega de dia passado sem baixa" : `${atrasadas.length} entregas de dias passados sem baixa`}
          </summary>
          <div className="mt-2 divide-y divide-white/5 text-sm">
            {atrasadas.map((a) => (
              <Link key={a.id} href={`/pedidos/${a.id}`} className="flex justify-between gap-3 py-2">
                <span className="min-w-0 truncate">
                  {formatarData(a.data).slice(0, 5)} · nº {a.numero} · {a.nome}
                </span>
                <span className="whitespace-nowrap text-white/60">
                  {STATUS[a.status]?.nome ?? a.status} · {formatarReais(a.total)}
                </span>
              </Link>
            ))}
          </div>
        </details>
      )}
    </Pagina>
  );
}

type Conta = ReturnType<typeof contaDaRota>;

function CartaoRegiao({ regiao, conta, estimativa, bairros, href, dono }: { regiao: RegiaoRota; conta: Conta; estimativa: { km: number; minutos: number } | null; bairros: string[]; href: string; dono: boolean }) {
  const paradas = conta.entregas + conta.degustacoes;
  return (
    <Link href={href} className="block">
      <Cartao className="space-y-1">
        <div className="flex items-baseline justify-between gap-3">
          <h2 className="text-lg font-extrabold">{nomeRegiao(regiao)}</h2>
          <span className="whitespace-nowrap font-bold text-amarelo">
            {paradas} parada{paradas === 1 ? "" : "s"} →
          </span>
        </div>
        {bairros.length > 0 && <div className="truncate text-sm text-white/55">{bairros.join(", ")}</div>}
        <div className="text-sm">
          <b>{conta.caixas} caixas</b>
          {conta.degustacoes > 0 && ` · ${conta.degustacoes} degustação(ões)`}
          {estimativa && <span className="text-white/60"> · ~{km(Math.round(estimativa.km))} · {tempo(estimativa.minutos)}</span>}
        </div>
        <div className="text-sm text-white/60">
          Vendido {formatarReais(conta.vendido)}
          {conta.receber > 0 && ` · falta receber ${formatarReais(conta.receber)}`}
          {dono && conta.lucro + conta.lucroReceber > 0 && ` · lucro ${formatarReais(conta.lucro + conta.lucroReceber)}`}
        </div>
        {conta.aConfirmar > 0 && (
          <div className="text-sm font-semibold text-orange-200">
            {conta.aConfirmar} pedido(s) falta confirmar · {formatarReais(conta.valorAConfirmar)}
          </div>
        )}
        {conta.feitas > 0 && <div className="text-sm text-emerald-300">{conta.feitas} de {paradas} concluída(s)</div>}
        {regiao === "outras" && <div className="text-sm text-orange-200">Endereço sem cidade reconhecida: confira o cadastro do cliente.</div>}
      </Cartao>
    </Link>
  );
}

function FechamentoRota({ conta, dono }: { conta: Conta; dono: boolean }) {
  const linhas: [string, number, string][] = [
    ["Vendido nesta rota", conta.vendido, ""],
    ["Já recebido", conta.vendido - conta.receber, "text-emerald-300"],
    ["Falta receber", conta.receber, conta.receber > 0 ? "text-orange-200" : ""],
    ...(dono
      ? ([
          ["Lucro já no bolso", conta.lucro, "text-emerald-300"],
          ["Lucro que entra quando pagarem", conta.lucroReceber, ""],
        ] as [string, number, string][])
      : []),
  ];
  return (
    <Cartao className="mb-3 space-y-1 text-sm tabular-nums">
      <h3 className="font-bold">Conta da rota</h3>
      {linhas.map(([rotulo, valor, cor]) => (
        <div key={rotulo} className="flex justify-between gap-3">
          <span className="text-white/60">{rotulo}</span>
          <span className={`font-semibold ${cor}`}>{formatarReais(valor)}</span>
        </div>
      ))}
      {conta.aConfirmar > 0 && (
        <p className="pt-1 text-orange-200">
          Fora da conta: {conta.aConfirmar} pedido(s) que falta confirmar ({formatarReais(conta.valorAConfirmar)}).
        </p>
      )}
    </Cartao>
  );
}

function CartaoParada({ p, numero, chegada, proxima, trecho }: { p: Parada; numero?: number; chegada?: string; proxima?: boolean; trecho?: Trecho }) {
  const degustacao = p.tipo === "degustacao";
  const corNumero = p.feita ? "bg-white/20 text-white" : degustacao ? "bg-pink-500 text-white" : proxima ? "bg-green-600 text-white" : "bg-amarelo text-roxo-escuro";
  return (
    <Cartao id={numero ? `parada-${numero}` : undefined} className={proxima ? "ring-2 ring-green-500/70" : ""}>
      <div className="flex items-start gap-3">
        <div className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-lg font-extrabold ${corNumero}`}>{p.feita ? "✓" : (numero ?? "?")}</div>
        <div className="min-w-0 flex-1">
          {proxima && <div className="text-xs font-bold uppercase tracking-wide text-green-400">Próxima parada</div>}
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold">{p.titulo}</span>
            {degustacao ? (
              <Etiqueta cor="bg-pink-500/20 text-pink-200">🍨 degustação · {p.hora}</Etiqueta>
            ) : (
              <>
                <Etiqueta cor="bg-white/10 text-white/70">nº {p.numero}</Etiqueta>
                {p.minimo != null && (p.caixas ?? 0) < p.minimo && <Etiqueta cor="bg-amarelo/15 text-amarelo">abaixo do mínimo ({p.caixas} de {p.minimo})</Etiqueta>}
                {p.hora && <Etiqueta cor="bg-orange-400/15 text-orange-200">⏰ {p.hora}</Etiqueta>}
              </>
            )}
          </div>
          <div className="text-sm text-white/70">{[p.endereco, p.cidade].filter(Boolean).join(" · ") || "Sem endereço cadastrado"}</div>
          {chegada && (
            <div className="text-sm text-white/50">
              Chega ~{chegada}
              {trecho && ` · ${km(trecho.km)} da parada anterior`}
            </div>
          )}
          {!degustacao && (
            <div className="mt-1 text-sm">
              <b>{p.caixas} caixa(s)</b>
              {p.itens && <span className="text-white/60"> · {p.itens}</span>}
              {(p.receber_centavos ?? 0) > 0 ? (
                <div className="font-semibold text-amarelo">
                  {p.feita ? "Entregue, falta receber" : p.fiado ? "Fiado" : "Cobrar"} {formatarReais(p.receber_centavos!)} · {PAGAMENTO[p.forma!] ?? p.forma}
                </div>
              ) : (
                <div className="text-emerald-300">Já pago</div>
              )}
            </div>
          )}
          {p.observacoes && <div className="mt-1 whitespace-pre-line text-sm text-white/60">📝 {p.observacoes}</div>}
        </div>
      </div>
      {!p.feita && (
        <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
          {p.ponto && (
            <>
              <a href={linkNavegar(p.ponto)} target="_blank" rel="noopener" className="flex min-h-11 items-center justify-center rounded-xl bg-sky-600 font-semibold text-white">
                Navegar
              </a>
              <a href={linkNavegar(p.ponto, "waze")} target="_blank" rel="noopener" className="flex min-h-11 items-center justify-center rounded-xl bg-white/10 font-semibold">
                Waze
              </a>
            </>
          )}
          {p.whatsapp && (
            <a
              href={linkWhatsapp(p.whatsapp, degustacao ? "Oi! Aqui é da StarTop, estou a caminho da degustação 🍨" : `Oi! Aqui é da StarTop, estou a caminho com o seu pedido nº ${p.numero} 🚚`)}
              target="_blank"
              rel="noopener"
              className="flex min-h-11 items-center justify-center rounded-xl bg-green-600/80 font-semibold text-white"
            >
              Avisar no Whats
            </a>
          )}
          {!degustacao && p.status === "separado" && <BotaoAvancar id={p.id} status="saiu_para_entrega" rotulo="Saiu" />}
          {!degustacao && p.status === "saiu_para_entrega" && (p.fiado || !p.receber_centavos) && <BotaoAvancar id={p.id} status="entregue" rotulo="Entregue ✓" />}
          {!degustacao && p.status === "saiu_para_entrega" && !p.fiado && (p.receber_centavos ?? 0) > 0 && (
            <div className="col-span-2 sm:col-span-4">
              <EntregarReceber id={p.id} valor={p.receber_centavos!} forma={p.forma!} />
            </div>
          )}
          {!degustacao && p.status && ["novo", "confirmado"].includes(p.status) && (
            <Link href={`/pedidos/${p.id}`} className="flex min-h-11 items-center justify-center rounded-xl text-sm text-orange-200 ring-1 ring-orange-400/40">
              {p.status === "novo" ? "Falta confirmar" : "Falta separar"}
            </Link>
          )}
          {degustacao && p.status_degustacao === "confirmada" && (
            <form action={marcarDegustacaoFeita}>
              <input type="hidden" name="id" value={p.id} />
              <button className="min-h-11 w-full rounded-xl bg-emerald-600 font-semibold text-white">Feita ✓</button>
            </form>
          )}
          {degustacao && p.status_degustacao === "pedida" && (
            <Link href="/whatsapp/degustacoes" className="flex min-h-11 items-center justify-center rounded-xl text-sm text-orange-200 ring-1 ring-orange-400/40">
              Falta confirmar
            </Link>
          )}
        </div>
      )}
    </Cartao>
  );
}
