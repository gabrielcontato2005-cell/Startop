import Link from "next/link";
import AtivarApito from "@/components/ativar-apito";
import InstalarApp from "@/components/instalar-app";
import AoVivo from "@/components/ao-vivo";
import { Alerta, Bloco, Delta, FaixaKpi, Kpi, STATUS_ESCURO, TopoCelular } from "@/components/painel";
import { NOME_CLIENTE_SQL, STATUS } from "@/lib/dados";
import { consultar, consultarUm } from "@/lib/db";
import { formatarReais } from "@/lib/regras/dinheiro";
import { hojeSP, somarDias } from "@/lib/regras/horario";
import { variacao } from "@/lib/regras/trafego";
import { exigirUsuario } from "@/lib/sessao";
import CartaoRobo from "./cartao-robo";

type PedidoDia = { id: string; numero: number; nome_loja: string; tipo: string; hora: string | null; status: string; total_caixas: number; total_centavos: number };
type Resumo = { pedidos: number; caixas: number; faturamento: number; lucro: number };

async function pedidosDoDia(hoje: string) {
  return consultar<PedidoDia>(
    `select p.id, p.numero, ${NOME_CLIENTE_SQL} as nome_loja, p.tipo, to_char(p.hora_agendada, 'HH24:MI') as hora, p.status, p.total_caixas, p.total_centavos
       from pedidos p join clientes c on c.id = p.cliente_id
      where p.data_agendada = $1 and p.status <> 'cancelado'
      order by p.status = 'entregue', p.hora_agendada nulls last, p.numero`,
    [hoje],
  );
}

async function resumoDoDia(dia: string) {
  return (await consultarUm<Resumo>(
    `select count(*) as pedidos, coalesce(sum(total_caixas), 0) as caixas, coalesce(sum(total_centavos), 0) as faturamento,
            coalesce(sum(lucro_recebido_centavos), 0) as lucro
       from v_vendas where data_agendada = $1`,
    [dia],
  ))!;
}

function dataLonga(d: string) {
  const t = new Intl.DateTimeFormat("pt-BR", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(`${d}T12:00:00Z`));
  return t.charAt(0).toUpperCase() + t.slice(1);
}

function ListaDoDia({ pedidos }: { pedidos: PedidoDia[] }) {
  if (pedidos.length === 0) return <p className="rounded-2xl border border-dashed border-white/15 p-6 text-center text-sm text-white/50">Nenhuma entrega ou retirada hoje.</p>;
  return (
    <ul className="grid gap-x-6 lg:grid-cols-2">
      {pedidos.map((p) => (
        <li key={p.id} className="border-b border-white/5">
          <Link href={`/pedidos/${p.id}`} className="flex items-center gap-3 py-2.5 text-sm hover:bg-white/[0.03]">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-violet-500/20 text-xs font-bold text-violet-200 ring-1 ring-violet-400/30">
              {p.hora ?? "—"}
            </span>
            <div className="min-w-0 flex-1">
              <div className="truncate font-semibold">{p.nome_loja}</div>
              <div className="text-xs text-white/50">
                {p.tipo === "entrega" ? "Entrega" : "Retirada"} · {p.total_caixas} cx · {formatarReais(p.total_centavos)}
              </div>
            </div>
            <span className={`shrink-0 whitespace-nowrap rounded-full px-2 py-0.5 text-[10px] font-bold ring-1 ${STATUS_ESCURO[p.status] ?? STATUS_ESCURO.novo}`}>
              {STATUS[p.status]?.nome ?? p.status}
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

export default async function Inicio() {
  const u = await exigirUsuario();
  const hoje = hojeSP();
  const primeiroNome = u.nome.split(" ")[0];
  const separacao = (
    <span className="flex gap-3">
      <Link href="/rotas" className="whitespace-nowrap text-xs font-semibold text-amarelo">
        Rotas do dia →
      </Link>
      <Link href="/separacao" className="whitespace-nowrap text-xs font-semibold text-amarelo">
        Separação →
      </Link>
    </span>
  );
  const cabecalho = (
    <header className="mb-5 flex flex-wrap items-center gap-3">
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-3">
          <h1 className="text-2xl font-extrabold tracking-tight lg:text-3xl">Olá, {primeiroNome}</h1>
          <AoVivo atualizadoEm={new Date().toISOString()} />
        </div>
        <p className="mt-0.5 text-sm text-white/50">{dataLonga(hoje)}</p>
      </div>
      {u.perfil !== "entregador" && (
        <Link href="/pedidos/novo" className="hidden rounded-2xl bg-gradient-to-br from-amarelo to-laranja px-4 py-2.5 text-sm font-extrabold text-roxo-escuro shadow-lg shadow-amarelo/20 sm:block">
          + Novo pedido
        </Link>
      )}
    </header>
  );

  if (u.perfil !== "dono") {
    const pedidos = await pedidosDoDia(hoje);
    return (
      <div className="px-4 pb-28 pt-4 lg:px-8 lg:pb-10 lg:pt-6">
        <TopoCelular />
        {cabecalho}
        {u.perfil !== "entregador" && (
          <div className="mb-5">
            <InstalarApp publico="equipe">
              <AtivarApito />
            </InstalarApp>
          </div>
        )}
        {u.perfil !== "entregador" && <CartaoRobo />}
        <Bloco titulo="Entregas e retiradas de hoje" direita={separacao}>
          <ListaDoDia pedidos={pedidos} />
        </Bloco>
      </div>
    );
  }

  const inicioHoje = new Date(`${hoje}T00:00:00-03:00`).toISOString();
  const [dia, ontem, mes, mesAntes, aReceber, sumidos, estoqueBaixo, novos, serie, top, leads, pedidos, doTrafego] = await Promise.all([
    resumoDoDia(hoje),
    resumoDoDia(somarDias(hoje, -1)),
    // lucro só de pedido pago; o dos pedidos ainda não pagos aparece à parte, como "a receber"
    consultarUm<{ faturamento: number; lucro: number; lucro_a_receber: number; caixas: number }>(
      `select coalesce(sum(total_centavos), 0) as faturamento, coalesce(sum(lucro_recebido_centavos), 0) as lucro,
              coalesce(sum(lucro_a_receber_centavos), 0) as lucro_a_receber, coalesce(sum(total_caixas), 0) as caixas
         from v_vendas where date_trunc('month', data_agendada) = date_trunc('month', $1::date) and data_agendada <= $1`,
      [hoje],
    ),
    // mês passado até o mesmo dia, para comparar de igual para igual
    consultarUm<{ faturamento: number; lucro: number }>(
      `select coalesce(sum(total_centavos), 0) as faturamento, coalesce(sum(lucro_recebido_centavos), 0) as lucro
         from v_vendas where data_agendada >= date_trunc('month', $1::date - interval '1 month') and data_agendada <= ($1::date - interval '1 month')`,
      [hoje],
    ),
    consultarUm<{ valor: number; pedidos: number }>(
      `select coalesce(sum(total_centavos - pago_centavos), 0) as valor, count(*) as pedidos
         from v_vendas where status_pagamento <> 'pago' and status = 'entregue'`,
    ),
    consultarUm<{ n: number }>(`select count(*) as n from v_cliente_metricas m join clientes c on c.id = m.cliente_id where c.ativo and m.sumido and not c.consumidor_final`),
    consultarUm<{ n: number }>(`select count(*) as n from v_estoque where ativo and abaixo_minimo`),
    consultarUm<{ n: number }>(`select count(*) as n from pedidos where status = 'novo'`),
    consultar<{ data: string; faturamento: number; caixas: number }>(
      `select d::date::text as data, coalesce(r.faturamento_centavos, 0) as faturamento, coalesce(r.caixas, 0) as caixas
         from generate_series($1::date - 13, $1::date, interval '1 day') d
         left join v_resumo_diario r on r.data = d::date
        order by d`,
      [hoje],
    ),
    consultar<{ nome: string; caixas: number; total: number }>(
      `select pr.nome, sum(i.quantidade) as caixas, sum(i.total_centavos) as total
         from itens_pedido i join v_vendas p on p.id = i.pedido_id join v_produtos pr on pr.id = i.produto_id
        where date_trunc('month', p.data_agendada) = date_trunc('month', $1::date) and p.data_agendada <= $1
        group by pr.nome order by caixas desc, total desc limit 5`,
      [hoje],
    ),
    // se a migration dos leads do atacado não rodou, o painel abre sem esse cartão
    consultarUm<{ n: number; quentes: number }>(
      `select count(*) as n, count(*) filter (where temperatura = 'quente') as quentes from leads_atacado where criado_em >= $1`,
      [inicioHoje],
    ).catch(() => null),
    pedidosDoDia(hoje),
    // vendas marcadas como "cliente novo (tráfego)" no mês
    consultarUm<{ clientes: number; total: number }>(
      `select count(distinct cliente_id) as clientes, coalesce(sum(total_centavos), 0) as total from pedidos
        where origem_venda = 'trafego' and status not in ('novo', 'cancelado')
          and date_trunc('month', data_agendada) = date_trunc('month', $1::date) and data_agendada <= $1`,
      [hoje],
    ).catch(() => null),
  ]);

  const maxSerie = Math.max(1, ...serie.map((d) => d.faturamento));
  const total14 = serie.reduce((s, d) => s + d.faturamento, 0);
  const caixas14 = serie.reduce((s, d) => s + d.caixas, 0);
  const maxTop = Math.max(1, ...top.map((t) => t.caixas));
  const melhorDia = serie.reduce((m, d) => (d.faturamento > m.faturamento ? d : m), serie[0]);

  const cartaoTrafego = (
    <Link href="/trafego" className="block overflow-hidden rounded-2xl bg-gradient-to-b from-violet-700/60 to-roxo-escuro p-4 ring-1 ring-amarelo/30">
      <span className="rounded-md bg-amarelo px-1.5 py-0.5 text-[10px] font-black text-roxo-escuro">AO VIVO</span>
      <div className="mt-2 text-sm font-extrabold leading-tight">Sala de tráfego</div>
      <div className="mt-1 text-xs text-white/60">Qual anúncio está trazendo cliente agora</div>
      <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-xs">
        {leads && (
          <span>
            <b className="text-lg text-amarelo">{leads.n}</b> leads hoje · {leads.quentes} quentes
          </span>
        )}
        {doTrafego && (
          <span>
            <b className="text-lg text-amarelo">{doTrafego.clientes}</b> clientes do tráfego no mês · {formatarReais(doTrafego.total)}
          </span>
        )}
      </div>
    </Link>
  );

  return (
    <div className="px-4 pb-28 pt-4 lg:px-8 lg:pb-10 lg:pt-6">
      <TopoCelular
        direita={
          <Link href="/trafego" className="rounded-full bg-white/5 px-3 py-1.5 text-xs font-semibold text-white/70 ring-1 ring-white/10">
            ▶ Sala de tráfego
          </Link>
        }
      />
      {cabecalho}
      <div className="mb-5">
        <InstalarApp publico="equipe">
          <AtivarApito />
        </InstalarApp>
      </div>
      <CartaoRobo dono />

      <FaixaKpi>
        <Kpi
          icone="$"
          rotulo="Vendas de hoje"
          valor={formatarReais(dia.faturamento)}
          delta={<Delta v={variacao(dia.faturamento, ontem.faturamento)} comparacao="vs ontem" />}
          detalhe={`${dia.pedidos} pedidos · ${dia.caixas} cx`}
        />
        <Kpi
          icone="📦"
          rotulo="Caixas de hoje"
          valor={String(dia.caixas)}
          delta={<Delta v={variacao(dia.caixas, ontem.caixas)} comparacao="vs ontem" />}
          detalhe={`ontem: ${ontem.caixas} cx`}
        />
        <Kpi
          icone="💰"
          rotulo="Faturamento do mês"
          valor={formatarReais(mes!.faturamento)}
          delta={<Delta v={variacao(mes!.faturamento, mesAntes!.faturamento)} comparacao="vs mês passado" />}
          detalhe={`${mes!.caixas} cx no mês`}
        />
        <Kpi
          icone="★"
          ouro
          rotulo="Lucro do mês"
          valor={formatarReais(mes!.lucro)}
          delta={<Delta v={variacao(mes!.lucro, mesAntes!.lucro)} comparacao="vs mês passado" />}
          detalhe={`pago · + ${formatarReais(mes!.lucro_a_receber)} a receber`}
        />
      </FaixaKpi>

      <Bloco titulo="Para resolver hoje">
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
          <Alerta href="/pedidos?filtro=novos" icone="🧾" titulo="Confirmar" numero={novos!.n} texto="Pedidos novos esperando confirmação" ouro={novos!.n > 0} />
          <Alerta
            href="/pedidos?filtro=a_receber"
            icone="💸"
            titulo="Cobrar"
            numero={aReceber!.pedidos}
            texto={`${formatarReais(aReceber!.valor)} entregues sem pagar`}
          />
          <Alerta href="/clientes?filtro=sumidos" icone="📲" titulo="Chamar" numero={sumidos!.n} texto="Clientes sumidos para chamar no WhatsApp" />
          <Alerta href="/estoque" icone="▦" titulo="Repor" numero={estoqueBaixo!.n} texto="Produtos abaixo do estoque mínimo" />
        </div>
      </Bloco>

      <div className="grid gap-x-5 xl:grid-cols-[1.6fr_1fr]">
        <Bloco
          titulo="Vendas dos últimos 14 dias"
          direita={
            <span className="text-xs text-white/50">
              {formatarReais(total14)} · {caixas14} cx
            </span>
          }
        >
          <div className="flex h-44 items-end gap-1.5">
            {serie.map((d) => {
              const eHoje = d.data === hoje;
              const altura = d.faturamento ? Math.max(4, (d.faturamento / maxSerie) * 100) : 2;
              return (
                <div key={d.data} className="group flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1" title={`${d.data.slice(8, 10)}/${d.data.slice(5, 7)}: ${formatarReais(d.faturamento)} · ${d.caixas} cx`}>
                  <span className="hidden text-[9px] tabular-nums text-white/60 group-hover:block">{Math.round(d.faturamento / 100)}</span>
                  <div
                    className={`w-full rounded-t-md ${eHoje ? "bg-gradient-to-t from-laranja to-amarelo" : d === melhorDia && d.faturamento ? "bg-violet-400" : "bg-violet-500/50"}`}
                    style={{ height: `${altura}%` }}
                  />
                  <span className={`text-[9px] tabular-nums ${eHoje ? "font-bold text-amarelo" : "text-white/40"}`}>{d.data.slice(8, 10)}</span>
                </div>
              );
            })}
          </div>
          {melhorDia?.faturamento > 0 && (
            <p className="mt-2 text-[11px] text-white/45">
              Melhor dia: {melhorDia.data.slice(8, 10)}/{melhorDia.data.slice(5, 7)} com {formatarReais(melhorDia.faturamento)}. Hoje em dourado.
            </p>
          )}
        </Bloco>

        <Bloco titulo="👑 Mais vendidos do mês" direita={<Link href="/relatorios" className="text-xs font-semibold text-amarelo">Relatórios →</Link>}>
          {top.length === 0 ? (
            <p className="text-sm text-white/50">Nenhuma venda no mês ainda.</p>
          ) : (
            <ol className="space-y-3">
              {top.map((t, i) => (
                <li key={t.nome} className="flex items-center gap-3">
                  <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-xs font-black ${i === 0 ? "bg-amarelo text-roxo-escuro" : "bg-white/10 text-white/80"}`}>{i + 1}</span>
                  <div className="min-w-0 flex-1">
                    <div className="flex justify-between gap-2 text-sm">
                      <span className="truncate font-semibold">{t.nome}</span>
                      <span className="shrink-0 tabular-nums text-white/70">{t.caixas} cx</span>
                    </div>
                    <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-white/10">
                      <div className={`h-full rounded-full ${i === 0 ? "bg-amarelo" : "bg-violet-400"}`} style={{ width: `${(t.caixas / maxTop) * 100}%` }} />
                    </div>
                  </div>
                </li>
              ))}
            </ol>
          )}
        </Bloco>
      </div>

      <Bloco titulo="Entregas e retiradas de hoje" direita={separacao}>
        <ListaDoDia pedidos={pedidos} />
      </Bloco>

      {cartaoTrafego}
    </div>
  );
}
