import { headers } from "next/headers";
import Link from "next/link";
import { Abas, Cartao, Etiqueta, Numero, Pagina, Secao, Vazio } from "@/components/ui";
import { STATUS } from "@/lib/dados";
import { consultar, consultarUm } from "@/lib/db";
import { formatarReais } from "@/lib/regras/dinheiro";
import { formatarData } from "@/lib/regras/horario";
import { REGIOES_DE_PRECO, TABELAS_DE_PRECO } from "@/lib/regras/preco-regiao";
import { linkWhatsapp } from "@/lib/regras/telefone";
import { lerPeriodo } from "@/lib/relatorios";
import { exigirEquipe } from "@/lib/sessao";
import Copiar from "./copiar";

export const metadata = { title: "Catálogo para clientes" };

export default async function CatalogoClientes({ searchParams }: PageProps<"/catalogo">) {
  const u = await exigirEquipe();
  const dono = u.perfil === "dono";
  const p = lerPeriodo(await searchParams);
  const h = await headers();
  const link = `${h.get("x-forwarded-proto") ?? "https"}://${h.get("host") ?? ""}/pedir`;
  const convite = `Agora você faz seu pedido de açaí e sorvete direto pelo nosso catálogo, em 1 minuto, e acompanha a entrega: ${link}`;

  // vendas do catálogo (pedidos confirmados em diante, sem cancelados), contra o total do período
  const [r, recentes] = await Promise.all([
    consultarUm<{ pedidos: number; faturamento: number; lucro: number; lucro_a_receber: number; caixas: number; clientes: number; novos: number; total: number; aguardando: number }>(
      `select count(*) filter (where p.canal = 'catalogo') as pedidos,
              coalesce(sum(v.total_centavos) filter (where p.canal = 'catalogo'), 0) as faturamento,
              coalesce(sum(v.lucro_recebido_centavos) filter (where p.canal = 'catalogo'), 0) as lucro,
              coalesce(sum(v.lucro_a_receber_centavos) filter (where p.canal = 'catalogo'), 0) as lucro_a_receber,
              coalesce(sum(v.total_caixas) filter (where p.canal = 'catalogo'), 0) as caixas,
              count(distinct v.cliente_id) filter (where p.canal = 'catalogo') as clientes,
              (select count(*) from clientes c where c.veio_do_catalogo and (c.criado_em at time zone 'America/Sao_Paulo')::date between $1 and $2) as novos,
              coalesce(sum(v.total_centavos), 0) as total,
              (select count(*) from pedidos where canal = 'catalogo' and status = 'novo') as aguardando
         from v_vendas v join pedidos p on p.id = v.id
        where v.data_agendada between $1 and $2`,
      [p.de, p.ate],
    ),
    consultar<{ id: string; numero: number; nome_loja: string; status: string; data_agendada: string; total_centavos: number }>(
      `select p.id, p.numero, c.nome_loja, p.status, p.data_agendada, p.total_centavos
         from pedidos p join clientes c on c.id = p.cliente_id
        where p.canal = 'catalogo' order by p.criado_em desc limit 15`,
    ),
  ]);
  const ticket = r!.pedidos ? Math.round(r!.faturamento / r!.pedidos) : 0;
  const parte = r!.total ? Math.round((100 * r!.faturamento) / r!.total) : 0;

  return (
    <Pagina titulo="Catálogo para clientes" voltar="/mais">
      <Cartao className="mb-5">
        <p className="mb-3 text-sm text-white/70">
          Mande este link para os clientes (WhatsApp, bio do Instagram, anúncios). Eles escolhem os sabores, pedem e acompanham a
          entrega. O pedido chega aqui como <b>Novo</b> para vocês confirmarem.
        </p>
        <div className="mb-3 break-all rounded-xl bg-black/30 px-3 py-2.5 font-mono text-sm text-amarelo">{link}</div>
        <div className="grid grid-cols-2 gap-2">
          <Copiar texto={link} />
          <a href={linkWhatsapp(null, convite)} target="_blank" rel="noreferrer" className="flex min-h-12 items-center justify-center rounded-xl bg-[#25D366] px-3 font-semibold text-white">
            Mandar no WhatsApp
          </a>
          {dono && (
            <Link href="/produtos/fotos" className="col-span-2 flex min-h-11 items-center justify-center rounded-xl bg-amarelo/15 text-sm font-semibold text-amarelo ring-1 ring-amarelo/30">
              Fotos e vídeos de cada sabor
            </Link>
          )}
          <a href="/pedir" target="_blank" className="col-span-2 flex min-h-11 items-center justify-center rounded-xl bg-white/5 text-sm font-semibold text-white/80 ring-1 ring-white/10">
            Abrir o catálogo como o cliente vê
          </a>
        </div>
        {REGIOES_DE_PRECO.map((id) => {
          const t = TABELAS_DE_PRECO[id];
          return (
            <div key={id} className="mt-4 border-t border-white/10 pt-4">
              <b className="block text-sm">📍 Só para {t.nome}</b>
              <p className="mb-2 mt-1 text-sm text-white/70">
                O cliente preenche CEP, quem recebe e telefone, e já vê o preço da região{t.acima_de_km ? ` quando fica a mais de ${t.acima_de_km} km` : ""}.
              </p>
              <div className="mb-3 break-all rounded-xl bg-black/30 px-3 py-2.5 font-mono text-sm text-amarelo">{link.replace(/\/pedir$/, t.pagina)}</div>
              <div className="grid grid-cols-2 gap-2">
                <Copiar texto={link.replace(/\/pedir$/, t.pagina)} />
                <a href={t.pagina} target="_blank" className="flex min-h-12 items-center justify-center rounded-xl bg-white/5 px-3 text-sm font-semibold text-white/80 ring-1 ring-white/10">
                  Abrir como cliente
                </a>
                <a href={t.artes.acai} target="_blank" className="flex min-h-11 items-center justify-center rounded-xl bg-white/5 px-3 text-sm font-semibold text-white/80 ring-1 ring-white/10">
                  Foto do açaí
                </a>
                <a href={t.artes.sorvete} target="_blank" className="flex min-h-11 items-center justify-center rounded-xl bg-white/5 px-3 text-sm font-semibold text-white/80 ring-1 ring-white/10">
                  Foto do sorvete
                </a>
              </div>
            </div>
          );
        })}
        <p className="mt-3 text-xs text-white/45">
          Nos anúncios, use o link com <span className="font-mono">?utm_source=facebook&utm_medium=paid&utm_campaign=NOME</span>: o pedido de cliente
          novo entra marcado como tráfego e aparece na Sala de tráfego.
        </p>
      </Cartao>

      {r!.aguardando > 0 && (
        <Link href="/pedidos?filtro=novos" className="mb-5 block rounded-2xl bg-amarelo/15 p-4 font-bold text-amarelo ring-1 ring-amarelo/40">
          {r!.aguardando} pedido{r!.aguardando === 1 ? "" : "s"} do catálogo esperando confirmação ›
        </Link>
      )}

      {dono && (
        <Secao titulo={`Vendas pelo catálogo · ${p.nome}`}>
          <Abas
            ativo={p.chave}
            itens={[
              { valor: "7d", rotulo: "7 dias", href: "/catalogo?p=7d" },
              { valor: "mes", rotulo: "Este mês", href: "/catalogo?p=mes" },
              { valor: "mes_passado", rotulo: "Mês passado", href: "/catalogo?p=mes_passado" },
              { valor: "30d", rotulo: "30 dias", href: "/catalogo?p=30d" },
            ]}
          />
          <div className="grid grid-cols-2 gap-3">
            <Numero rotulo="Faturamento" valor={formatarReais(r!.faturamento)} detalhe={`${parte}% de tudo que vendeu`} />
            <Numero rotulo="Lucro (pago)" valor={formatarReais(r!.lucro)} detalhe={`+ ${formatarReais(r!.lucro_a_receber)} a receber`} destaque />
            <Numero rotulo="Ticket médio" valor={formatarReais(ticket)} detalhe={`${r!.pedidos} pedidos · ${r!.caixas} caixas`} />
            <Numero rotulo="Clientes" valor={r!.clientes} detalhe={`${r!.novos} cadastro${r!.novos === 1 ? "" : "s"} novo${r!.novos === 1 ? "" : "s"} pelo catálogo`} />
          </div>
        </Secao>
      )}

      <Secao titulo="Últimos pedidos do catálogo">
        {recentes.length === 0 ? (
          <Vazio>Nenhum pedido pelo catálogo ainda. Mande o link para os clientes.</Vazio>
        ) : (
          <Cartao className="divide-y divide-white/5 p-0">
            {recentes.map((x) => (
              <Link key={x.id} href={`/pedidos/${x.id}`} className="flex items-center justify-between gap-2 px-4 py-3">
                <span className="min-w-0">
                  <span className="block truncate font-medium">{x.nome_loja}</span>
                  <span className="text-sm text-white/50">nº {x.numero} · {formatarData(x.data_agendada)}</span>
                </span>
                <span className="shrink-0 text-right">
                  <span className="block font-bold tabular-nums">{formatarReais(x.total_centavos)}</span>
                  <Etiqueta cor={STATUS[x.status].cor}>{STATUS[x.status].nome}</Etiqueta>
                </span>
              </Link>
            ))}
          </Cartao>
        )}
      </Secao>
    </Pagina>
  );
}
