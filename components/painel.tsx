import Link from "next/link";
import type { ReactNode } from "react";

// Peças do molde escuro da StarTop (o mesmo da Sala de tráfego). O fundo e o menu lateral ficam em casca.tsx.

/** Logo no topo do celular (no computador o logo fica no menu lateral). */
export function TopoCelular({ direita }: { direita?: ReactNode }) {
  return (
    <div className="mb-4 flex items-center justify-between lg:hidden">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/atacado/logo-startop.png" alt="StarTop" className="h-9 w-auto" />
      {direita}
    </div>
  );
}

export function Bloco({ id, titulo, direita, children, className = "" }: { id?: string; titulo: string; direita?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section id={id} className={`mb-5 scroll-mt-4 rounded-3xl bg-white/[0.04] p-4 ring-1 ring-white/10 backdrop-blur ${className}`}>
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="text-sm font-bold sm:text-base">{titulo}</h2>
        {direita}
      </div>
      {children}
    </section>
  );
}

/** Seta verde/vermelha com a variação (0,12 = +12%). Em custo, cair é bom. */
export function Delta({ v, comparacao, menorMelhor, neutro }: { v: number | null; comparacao: string; menorMelhor?: boolean; neutro?: boolean }) {
  if (v == null) return <div className="text-[11px] text-white/35">sem base {comparacao}</div>;
  const subiu = v > 0.0005;
  const caiu = v < -0.0005;
  const bom = menorMelhor ? caiu : subiu;
  const cor = neutro || (!subiu && !caiu) ? "text-white/60" : bom ? "text-emerald-400" : "text-red-400";
  return (
    <div className="text-[11px] tabular-nums">
      <span className={`font-semibold ${cor}`}>
        {subiu ? "↗" : caiu ? "↘" : "→"} {subiu ? "+" : ""}
        {(v * 100).toFixed(1).replace(".", ",")}%
      </span>{" "}
      <span className="text-white/45">{comparacao}</span>
    </div>
  );
}

export function Kpi({
  icone,
  rotulo,
  valor,
  detalhe,
  ouro,
  delta,
  href,
}: {
  icone: string;
  rotulo: string;
  valor: ReactNode;
  detalhe?: ReactNode;
  ouro?: boolean;
  delta?: ReactNode;
  href?: string;
}) {
  const corpo = (
    <>
      <span
        className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-base font-black sm:h-11 sm:w-11 sm:rounded-2xl sm:text-lg lg:h-14 lg:w-14 lg:text-xl ${
          ouro ? "bg-gradient-to-br from-amarelo to-laranja text-roxo-escuro shadow-lg shadow-amarelo/20" : "bg-gradient-to-br from-violet-500 to-roxo text-white shadow-lg shadow-violet-900/40"
        }`}
      >
        {icone}
      </span>
      <div className="min-w-0">
        <div className="text-xs text-white/60">{rotulo}</div>
        <div className={`whitespace-nowrap text-lg font-extrabold tabular-nums sm:text-xl lg:text-[1.7rem] lg:leading-tight ${ouro ? "text-amarelo" : ""}`}>{valor}</div>
        {delta}
        {detalhe && <div className="mt-0.5 text-[10px] leading-tight text-white/40">{detalhe}</div>}
      </div>
    </>
  );
  const classe = "flex min-w-0 flex-col items-start gap-2 rounded-2xl sm:flex-row sm:gap-3 bg-white/[0.04] p-3 ring-1 ring-white/10 lg:bg-transparent lg:px-5 lg:ring-0";
  return href ? (
    <Link href={href} className={`${classe} transition hover:bg-white/[0.06]`}>
      {corpo}
    </Link>
  ) : (
    <div className={classe}>{corpo}</div>
  );
}

/** Linha de 4 números no topo: cartões soltos no celular, faixa única no computador. */
export function FaixaKpi({ children }: { children: ReactNode }) {
  return (
    <section className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4 lg:gap-0 lg:divide-x lg:divide-white/10 lg:rounded-3xl lg:bg-white/[0.04] lg:p-2 lg:ring-1 lg:ring-white/10">
      {children}
    </section>
  );
}

/** Cartão de alerta (como as decisões da Sala de tráfego): ícone, título, número e texto curto. */
export function Alerta({ href, icone, titulo, numero, texto, ouro }: { href: string; icone: string; titulo: string; numero: ReactNode; texto: string; ouro?: boolean }) {
  return (
    <Link
      href={href}
      className={`flex min-w-0 items-center gap-3 rounded-2xl p-3 ring-1 transition ${
        ouro ? "bg-gradient-to-br from-amarelo/25 to-amarelo/5 shadow-lg shadow-amarelo/10 ring-amarelo/70" : "bg-gradient-to-br from-violet-500/20 to-white/[0.03] ring-violet-400/40 hover:ring-violet-300/60"
      }`}
    >
      <span className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-xl text-xl ${ouro ? "bg-amarelo/90 text-roxo-escuro" : "bg-violet-500/40 text-white"}`}>{icone}</span>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2 text-base font-bold">
          {titulo}
          <span className="rounded-full bg-white/20 px-2 text-xs tabular-nums">{numero}</span>
        </div>
        <div className="text-xs leading-snug text-white/65">{texto}</div>
      </div>
      <span className="text-xl text-white/50">›</span>
    </Link>
  );
}

/** Pílula de status no fundo escuro. */
export const STATUS_ESCURO: Record<string, string> = {
  novo: "bg-white/10 text-white/70 ring-white/20",
  confirmado: "bg-sky-400/15 text-sky-200 ring-sky-400/30",
  separado: "bg-violet-400/15 text-violet-200 ring-violet-400/30",
  saiu_para_entrega: "bg-amarelo/15 text-amarelo ring-amarelo/40",
  aguardando_retirada: "bg-amarelo/15 text-amarelo ring-amarelo/40",
  entregue: "bg-emerald-400/15 text-emerald-300 ring-emerald-400/30",
  cancelado: "bg-red-500/15 text-red-300 ring-red-500/40",
};
