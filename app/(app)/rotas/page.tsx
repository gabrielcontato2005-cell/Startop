import Link from "next/link";
import { Abas, Aviso, Cartao, Etiqueta, Numero, Pagina, Vazio } from "@/components/ui";
import { lerConfig, NOME_CLIENTE_SQL } from "@/lib/dados";
import { consultar } from "@/lib/db";
import { formatarReais } from "@/lib/regras/dinheiro";
import { formatarData, hojeSP, somarDias } from "@/lib/regras/horario";
import { horariosDeChegada, linkNavegar, linksGoogleMaps, ordenarParadas, trechosEstimados, type Ponto, type Trecho } from "@/lib/regras/rota-dia";
import { formatarWhatsapp, linkWhatsapp } from "@/lib/regras/telefone";
import { localizarEndereco, textoEndereco, trechosPelaRua } from "@/lib/rota";
import { exigirUsuario } from "@/lib/sessao";
import { BotaoAvancar } from "../pedidos/botoes-status";
import { marcarDegustacaoFeita } from "./acoes";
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
  whatsapp: string | null;
  ponto: Ponto | null;
  feita: boolean;
  hora: string | null;
  // entrega
  numero?: number;
  status?: string;
  caixas?: number;
  itens?: string;
  receber_centavos?: number;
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

async function lerParadas(data: string, tipo: string): Promise<{ paradas: Parada[]; buscasPendentes: number }> {
  const [pedidos, degustacoes] = await Promise.all([
    tipo === "degustacoes"
      ? Promise.resolve([] as PedidoRota[])
      : consultar<PedidoRota>(
          `select p.id, p.numero, p.status, ${NOME_CLIENTE_SQL} as nome, c.whatsapp, c.id as cliente_id, c.logradouro, c.numero as numero_end, c.complemento,
                  c.bairro, c.cidade, c.uf, c.cep, c.lat::float8 as lat, c.lng::float8 as lng, to_char(p.hora_agendada, 'HH24:MI') as hora, p.total_caixas,
                  (select string_agg(i.quantidade || '× ' || vp.nome, ', ' order by vp.linha_ordem, vp.sabor) from itens_pedido i join v_produtos vp on vp.id = i.produto_id where i.pedido_id = p.id) as itens,
                  greatest(p.total_centavos - coalesce((select sum(valor_centavos) from pagamentos g where g.pedido_id = p.id), 0), 0) as receber,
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
             from degustacoes where data = $1 and status <> 'cancelada' order by periodo`,
          [data],
        ),
  ]);

  let buscas = 0;
  let pendentes = 0;
  const paradas: Parada[] = [];
  const achados = new Map<string, Ponto | null>(); // mesmo cliente com 2 pedidos: busca uma vez só
  for (const p of pedidos) {
    let ponto: Ponto | null = p.lat != null && p.lng != null ? { lat: p.lat, lng: p.lng } : (achados.get(p.cliente_id) ?? null);
    const end = { logradouro: p.logradouro ?? "", numero: p.numero_end ?? "", bairro: p.bairro ?? "", cidade: p.cidade ?? "", uf: p.uf ?? "RJ", cep: p.cep ?? "" };
    if (!ponto && !achados.has(p.cliente_id) && (p.logradouro || p.bairro || p.cep)) {
      if (buscas < MAX_BUSCAS) {
        buscas++;
        ponto = await localizarEndereco(end);
        achados.set(p.cliente_id, ponto);
        if (ponto) await consultar(`update clientes set lat = $2, lng = $3 where id = $1`, [p.cliente_id, ponto.lat, ponto.lng]);
      } else pendentes++;
    }
    paradas.push({
      chave: `p-${p.id}`,
      tipo: "entrega",
      id: p.id,
      titulo: p.nome,
      endereco: [textoEndereco({ logradouro: p.logradouro ?? "", numero: p.numero_end ?? "", bairro: p.bairro ?? "" }).replace(/, Brasil$/, ""), p.complemento].filter(Boolean).join(" · "),
      cidade: p.cidade,
      whatsapp: p.whatsapp,
      ponto,
      feita: p.status === "entregue",
      hora: p.hora,
      numero: p.numero,
      status: p.status,
      caixas: p.total_caixas,
      itens: p.itens,
      receber_centavos: p.receber,
      forma: p.forma_pagamento,
      observacoes: p.observacoes,
    });
  }
  for (const d of degustacoes) {
    let ponto: Ponto | null = d.lat != null && d.lng != null ? { lat: d.lat, lng: d.lng } : null;
    if (!ponto && (d.endereco || d.cidade)) {
      if (buscas < MAX_BUSCAS) {
        buscas++;
        ponto = await localizarEndereco({ logradouro: d.endereco ?? "", cidade: d.cidade ?? "", uf: "RJ" });
        if (ponto) await consultar(`update degustacoes set lat = $2, lng = $3 where id = $1`, [d.id, ponto.lat, ponto.lng]);
      } else pendentes++;
    }
    paradas.push({
      chave: `d-${d.id}`,
      tipo: "degustacao",
      id: d.id,
      titulo: [d.nome, d.loja].filter(Boolean).join(" · ") || formatarWhatsapp(d.whatsapp),
      endereco: d.endereco ?? "",
      cidade: d.cidade,
      whatsapp: d.whatsapp,
      ponto,
      feita: d.status === "feita",
      hora: d.periodo === "manha" ? "manhã" : "tarde",
      periodo: d.periodo,
      status_degustacao: d.status,
      observacoes: d.observacoes,
    });
  }
  return { paradas, buscasPendentes: pendentes };
}

const km = (n: number) => `${n.toLocaleString("pt-BR", { maximumFractionDigits: 1 })} km`;
const tempo = (min: number) => (min >= 60 ? `${Math.floor(min / 60)} h ${String(Math.round(min % 60)).padStart(2, "0")}` : `${Math.round(min)} min`);

export default async function Rotas({ searchParams }: PageProps<"/rotas">) {
  await exigirUsuario();
  const sp = await searchParams;
  const hoje = hojeSP();
  const data = typeof sp.data === "string" && /^\d{4}-\d{2}-\d{2}$/.test(sp.data) ? sp.data : hoje;
  const tipo = sp.tipo === "entregas" || sp.tipo === "degustacoes" ? sp.tipo : "juntos";
  const saida = typeof sp.saida === "string" && /^\d{2}:\d{2}$/.test(sp.saida) ? sp.saida : "08:00";
  const voltar = sp.voltar !== "nao";

  const cfg = await lerConfig();
  const origem: Ponto | null =
    cfg.fabrica_lat != null && cfg.fabrica_lng != null
      ? { lat: Number(cfg.fabrica_lat), lng: Number(cfg.fabrica_lng) }
      : await localizarEndereco({ logradouro: cfg.fabrica_endereco, cidade: "Itaguaí", uf: "RJ", cep: cfg.fabrica_cep ?? "" });

  const { paradas, buscasPendentes } = await lerParadas(data, tipo);
  const noMapa = paradas.filter((p) => p.ponto);
  const semPonto = paradas.filter((p) => !p.ponto);
  const abertas = noMapa.filter((p) => !p.feita);
  const feitas = noMapa.filter((p) => p.feita);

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
  const horarios = horariosDeChegada(saida, trechos, ordem.map((p) => MINUTOS_POR_PARADA[p.tipo]));
  const kmTotal = trechos.reduce((s, t) => s + t.km, 0);
  const minDirigindo = trechos.reduce((s, t) => s + t.minutos, 0);
  const minParado = ordem.reduce((s, p) => s + MINUTOS_POR_PARADA[p.tipo], 0);
  const entregas = paradas.filter((p) => p.tipo === "entrega");
  const caixas = entregas.filter((p) => !p.feita).reduce((s, p) => s + (p.caixas ?? 0), 0);
  const receber = entregas.filter((p) => !p.feita).reduce((s, p) => s + (p.receber_centavos ?? 0), 0);
  const porForma = new Map<string, number>();
  entregas.filter((p) => !p.feita && (p.receber_centavos ?? 0) > 0).forEach((p) => porForma.set(p.forma!, (porForma.get(p.forma!) ?? 0) + p.receber_centavos!));
  const cidades = [...new Set(ordem.map((p) => p.cidade).filter(Boolean))];
  const links = origem ? linksGoogleMaps(origem, ordem.map((p) => p.ponto!), voltar) : [];

  const numeroDe = new Map(ordem.map((p, i) => [p.chave, i + 1]));
  const marcadores: ParadaMapa[] = [
    ...ordem.map((p, i) => ({ lat: p.ponto!.lat, lng: p.ponto!.lng, numero: i + 1, titulo: p.titulo, tipo: p.tipo, feita: false, proxima: i === 0 })),
    ...feitas.map((p, i) => ({ lat: p.ponto!.lat, lng: p.ponto!.lng, numero: ordem.length + i + 1, titulo: p.titulo, tipo: p.tipo, feita: true, proxima: false })),
  ];

  const q = (mudar: Record<string, string>) => `/rotas?${new URLSearchParams({ data, tipo, saida, ...(voltar ? {} : { voltar: "nao" }), ...mudar })}`;
  const dias = [
    { valor: somarDias(hoje, -1), rotulo: "Ontem" },
    { valor: hoje, rotulo: "Hoje" },
    { valor: somarDias(hoje, 1), rotulo: "Amanhã" },
    { valor: somarDias(hoje, 2), rotulo: formatarData(somarDias(hoje, 2)).slice(0, 5) },
  ];

  return (
    <Pagina titulo="Rotas do dia" voltar="/mais">
      <Abas itens={dias.map((d) => ({ ...d, href: q({ data: d.valor }) }))} ativo={data} />
      <Abas
        itens={[
          { valor: "juntos", rotulo: "🚚+🍨 Tudo junto", href: q({ tipo: "juntos" }) },
          { valor: "entregas", rotulo: "🚚 Entregas", href: q({ tipo: "entregas" }) },
          { valor: "degustacoes", rotulo: "🍨 Degustações", href: q({ tipo: "degustacoes" }) },
        ]}
        ativo={tipo}
      />

      {paradas.length === 0 ? (
        <Vazio>
          Nenhuma {tipo === "degustacoes" ? "degustação" : tipo === "entregas" ? "entrega" : "entrega nem degustação"} em {formatarData(data)}.
        </Vazio>
      ) : (
        <>
          <div className="mb-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
            <Numero rotulo="Paradas" valor={`${ordem.length}${feitas.length ? ` + ${feitas.length} ✓` : ""}`} detalhe={cidades.join(", ") || undefined} destaque />
            <Numero rotulo={pelaRua ? "Km pela rua" : "Km (estimado)"} valor={km(kmTotal)} detalhe={voltar ? "ida e volta" : "só ida"} />
            <Numero rotulo="Tempo total" valor={tempo(minDirigindo + minParado)} detalhe={`${tempo(minDirigindo)} dirigindo`} />
            <Numero rotulo="Caixas a entregar" valor={caixas} detalhe={receber ? `${formatarReais(receber)} a receber` : undefined} />
          </div>
          {porForma.size > 0 && (
            <Cartao className="mb-3 text-sm">
              <span className="text-white/55">Cobrar na entrega: </span>
              {[...porForma].map(([f, v]) => `${PAGAMENTO[f] ?? f} ${formatarReais(v)}`).join(" · ")}
              {porForma.get("dinheiro") ? <span className="text-amarelo"> · leve troco</span> : null}
            </Cartao>
          )}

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
    </Pagina>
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
              {p.feita ? null : (p.receber_centavos ?? 0) > 0 ? (
                <div className="font-semibold text-amarelo">
                  Cobrar {formatarReais(p.receber_centavos!)} · {PAGAMENTO[p.forma!] ?? p.forma}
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
          {!degustacao && p.status === "saiu_para_entrega" && <BotaoAvancar id={p.id} status="entregue" rotulo="Entregue ✓" />}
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
