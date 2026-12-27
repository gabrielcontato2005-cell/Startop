import Link from "next/link";
import { notFound } from "next/navigation";
import { lerConfig } from "@/lib/dados";
import { consultar, consultarUm } from "@/lib/db";
import { CHEFE_DE_ROTAS, HORARIO_EQUIPE } from "@/lib/contatos-equipe";
import { diaACombinar, ROTA_SEMANAL } from "@/lib/regras/rota-semanal";
import { configAtacado } from "@/lib/leads-config";
import { NOME_ETAPA, ehCodigo, linhaDoTempo } from "@/lib/regras/catalogo";
import { formatarReais } from "@/lib/regras/dinheiro";
import { formatarData, formatarDataHora } from "@/lib/regras/horario";
import { linkWhatsapp } from "@/lib/regras/telefone";
import InstalarApp from "@/components/instalar-app";
import Atualizar from "./atualizar";

// Acompanhamento do pedido pelo cliente, pelo link que ele recebe ao pedir. Só quem tem o código vê.
export const dynamic = "force-dynamic";
export const metadata = { title: { absolute: "Acompanhar pedido · StarTop" }, robots: { index: false, follow: false } };

const PAGAMENTO: Record<string, string> = { pix: "Pix", dinheiro: "Dinheiro", cartao_credito: "Cartão" };

export default async function Acompanhar({ params }: PageProps<"/pedir/p/[codigo]">) {
  const { codigo } = await params;
  if (!ehCodigo(codigo)) notFound();
  const p = await consultarUm<{
    id: string; numero: number; status: string; tipo: string; data_agendada: string; forma_pagamento: string; status_pagamento: string;
    subtotal_centavos: number; desconto_centavos: number; taxa_entrega_centavos: number; acrescimo_cartao_centavos: number; total_centavos: number;
    criado_em: string; confirmado_em: string | null; concluido_em: string | null; motivo_cancelamento: string | null; observacoes: string | null; loja: string;
  }>(
    `select p.id, p.numero, p.status, p.tipo, p.data_agendada, p.forma_pagamento, p.status_pagamento, p.subtotal_centavos, p.desconto_centavos,
            p.taxa_entrega_centavos, p.acrescimo_cartao_centavos, p.total_centavos, p.criado_em, p.confirmado_em, p.concluido_em,
            p.motivo_cancelamento, p.observacoes, c.nome_loja as loja
       from pedidos p join clientes c on c.id = p.cliente_id
      where p.codigo_acompanhamento = $1`,
    [codigo],
  );
  if (!p) notFound();
  const [itens, cfg] = await Promise.all([
    consultar<{ nome: string; quantidade: number; total_centavos: number }>(
      `select vp.nome, i.quantidade, i.total_centavos from itens_pedido i join v_produtos vp on vp.id = i.produto_id
        where i.pedido_id = $1 order by vp.linha_ordem, vp.sabor`,
      [p.id],
    ),
    lerConfig(),
  ]);
  const whatsapp = cfg.fabrica_whatsapp ?? configAtacado.whatsapp;
  const { etapas, atual } = linhaDoTempo(p.status, p.tipo);
  const cancelado = atual < 0;
  const horaDa: Record<string, string | null> = { novo: p.criado_em, confirmado: p.confirmado_em, entregue: p.concluido_em };
  const semData = diaACombinar(p);
  const confirmado = !["novo", "cancelado"].includes(p.status);

  return (
    <main className="mx-auto max-w-md px-5 pb-16 pt-[max(1.5rem,env(safe-area-inset-top))]">
      <Atualizar segundos={cancelado || p.status === "entregue" ? 0 : 30} />
      <div className="mb-6 flex items-center gap-3">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/atacado/logo-startop.png" alt="StarTop" className="h-10 w-auto" />
        <div className="leading-tight">
          <div className="text-xs text-white/55">{p.loja}</div>
          <h1 className="text-xl font-extrabold">Pedido nº {p.numero}</h1>
        </div>
      </div>

      <section className="mb-5 rounded-2xl bg-white/[0.04] p-5 ring-1 ring-white/10">
        {cancelado ? (
          <div>
            <div className="text-lg font-extrabold text-red-300">Pedido cancelado</div>
            {p.motivo_cancelamento && <p className="mt-1 text-sm text-white/65">{p.motivo_cancelamento}</p>}
          </div>
        ) : (
          <ol className="space-y-0">
            {etapas.map((e, i) => {
              const feito = i <= atual;
              const agora = i === atual;
              return (
                <li key={e} className="relative flex gap-3 pb-5 last:pb-0">
                  {i < etapas.length - 1 && <span className={`absolute left-[13px] top-7 h-[calc(100%-20px)] w-0.5 ${i < atual ? "bg-amarelo" : "bg-white/15"}`} />}
                  <span
                    className={`relative z-10 flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-extrabold ${
                      feito ? "bg-amarelo text-roxo-escuro" : "bg-white/10 text-white/40"
                    } ${agora ? "ring-4 ring-amarelo/25" : ""}`}
                  >
                    {feito ? "✓" : i + 1}
                  </span>
                  <div className={feito ? "" : "text-white/40"}>
                    <div className={`font-bold ${agora ? "text-amarelo" : ""}`}>{NOME_ETAPA[e]}</div>
                    {feito && horaDa[e] && <div className="text-xs text-white/50">{formatarDataHora(horaDa[e])}</div>}
                    {agora && e === "novo" && <div className="text-xs text-white/55">Estamos conferindo o estoque. Já já confirmamos.</div>}
                  </div>
                </li>
              );
            })}
          </ol>
        )}
      </section>

      <section className="mb-5 rounded-2xl bg-white/[0.04] p-5 text-sm ring-1 ring-white/10">
        <div className="mb-3 text-white/60">
          {p.tipo === "retirada" ? "Retirada em" : semData ? "Entrega com" : p.status === "novo" ? "Entrega pedida para" : "Entrega em"} <b className="text-white">{semData ? "dia a combinar" : formatarData(p.data_agendada)}</b> · {PAGAMENTO[p.forma_pagamento]}
          {p.status_pagamento !== "pago" && <span> no ato da {p.tipo === "entrega" ? "entrega" : "retirada"}</span>}
        </div>
        {p.tipo === "entrega" && p.status === "novo" && (
          <p className="mb-3 rounded-xl bg-amarelo/10 p-3 text-amber-100 ring-1 ring-amarelo/30">🚚 {semData ? ROTA_SEMANAL.semDataDepois : ROTA_SEMANAL.depois}</p>
        )}
        <div className="space-y-1.5">
          {itens.map((i) => (
            <div key={i.nome} className="flex justify-between gap-3">
              <span><b className="text-amarelo">{i.quantidade}×</b> {i.nome}</span>
              <span className="tabular-nums text-white/70">{formatarReais(i.total_centavos)}</span>
            </div>
          ))}
        </div>
        <div className="mt-3 space-y-1 border-t border-white/10 pt-3">
          {p.desconto_centavos > 0 && <div className="flex justify-between text-emerald-300"><span>Desconto</span><span>− {formatarReais(p.desconto_centavos)}</span></div>}
          {p.tipo === "entrega" && (
            <div className="flex justify-between text-white/70">
              <span>Entrega</span>
              <span>{p.taxa_entrega_centavos > 0 ? formatarReais(p.taxa_entrega_centavos) : confirmado ? "grátis" : "a confirmar"}</span>
            </div>
          )}
          {p.acrescimo_cartao_centavos > 0 && <div className="flex justify-between text-white/70"><span>Cartão</span><span>{formatarReais(p.acrescimo_cartao_centavos)}</span></div>}
          <div className="flex justify-between text-base font-extrabold">
            <span>{confirmado ? "Total" : "Total estimado"}</span>
            <span className="text-amarelo">{formatarReais(p.total_centavos)}</span>
          </div>
          {p.status_pagamento === "pago" && <div className="text-right text-xs font-bold text-emerald-300">Pago ✓</div>}
        </div>
      </section>

      {p.status === "novo" ? (
        // link comum (página inteira), para o catálogo abrir do zero já no modo de alteração
        <a
          href={`/pedir?editar=${codigo}`}
          className="mb-3 flex min-h-14 items-center justify-center rounded-2xl bg-gradient-to-br from-amarelo to-laranja text-lg font-extrabold text-roxo-escuro"
        >
          ✏️ Alterar pedido
        </a>
      ) : (
        !cancelado &&
        p.status !== "entregue" && (
          <p className="mb-3 text-center text-sm text-white/55">Pedido já confirmado. Para mudar alguma coisa, fale com a gente no WhatsApp.</p>
        )
      )}
      <a
        href={linkWhatsapp(whatsapp, `Olá! Quero falar sobre o pedido nº ${p.numero}.`)}
        target="_blank"
        rel="noreferrer"
        className="flex min-h-14 items-center justify-center rounded-2xl bg-emerald-500 text-lg font-extrabold text-white"
      >
        Falar no WhatsApp
      </a>
      {!cancelado && p.status !== "entregue" && (
        <p className="mt-3 text-center text-sm text-white/60">
          Dúvidas sobre a entrega: {CHEFE_DE_ROTAS.nome}, {CHEFE_DE_ROTAS.papel},{" "}
          <a href={linkWhatsapp(CHEFE_DE_ROTAS.whatsapp, `Olá, ${CHEFE_DE_ROTAS.nome}! Sobre o pedido nº ${p.numero}.`)} className="font-bold text-emerald-300 underline">
            {CHEFE_DE_ROTAS.telefone}
          </a>
          <span className="block text-xs text-white/45">Atende {HORARIO_EQUIPE}.</span>
        </p>
      )}
      <Link href="/pedir" className="mt-3 flex min-h-12 items-center justify-center rounded-2xl bg-white/[0.06] font-bold ring-1 ring-white/15">
        Fazer novo pedido
      </Link>
      <div className="mt-8">
        <InstalarApp publico="cliente" />
      </div>
    </main>
  );
}
