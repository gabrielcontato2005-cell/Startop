import Link from "next/link";
import type { ComponentProps, ReactNode } from "react";

export function Pagina({ titulo, voltar, acao, children }: { titulo: string; voltar?: string; acao?: ReactNode; children: ReactNode }) {
  return (
    <div className="w-full max-w-3xl px-4 pb-28 pt-4 lg:px-8 lg:pb-10 lg:pt-6">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/atacado/logo-startop.png" alt="StarTop" className="mb-3 h-8 w-auto lg:hidden" />
      <header className="mb-4 flex items-center gap-2">
        {voltar && (
          <Link href={voltar} className="-ml-2 rounded-full p-2 text-2xl leading-none text-white/60" aria-label="Voltar">
            ‹
          </Link>
        )}
        <h1 className="flex-1 text-2xl font-extrabold tracking-tight lg:text-3xl">{titulo}</h1>
        {acao}
      </header>
      {children}
    </div>
  );
}

export function Cartao({ className = "", ...props }: ComponentProps<"div">) {
  // um fundo passado em className substitui o padrão (o Tailwind não garante qual das duas classes vence)
  const fundo = /(^|\s)bg-/.test(className) ? "" : "bg-white/[0.04]";
  return <div className={`rounded-2xl p-4 ring-1 ring-white/10 backdrop-blur ${fundo} ${className}`} {...props} />;
}

export function Secao({ titulo, children, acao }: { titulo: string; children: ReactNode; acao?: ReactNode }) {
  return (
    <section className="mb-5">
      <div className="mb-2 flex items-center justify-between">
        <h2 className="text-sm font-bold text-white/80">{titulo}</h2>
        {acao}
      </div>
      {children}
    </section>
  );
}

const ESTILOS = {
  primario: "bg-gradient-to-br from-violet-500 to-roxo text-white shadow-lg shadow-violet-900/40 active:brightness-95 disabled:from-white/10 disabled:to-white/10 disabled:text-white/40 disabled:shadow-none",
  secundario: "bg-white/5 text-violet-200 ring-1 ring-violet-400/40 active:bg-white/10 disabled:text-white/30",
  perigo: "bg-red-500/10 text-red-300 ring-1 ring-red-500/40 active:bg-red-500/20",
  destaque: "bg-gradient-to-br from-amarelo to-laranja text-roxo-escuro font-extrabold shadow-lg shadow-amarelo/20 active:brightness-95 disabled:from-white/10 disabled:to-white/10 disabled:text-white/40 disabled:shadow-none",
};

export type EstiloBotao = keyof typeof ESTILOS;

export function classeBotao(estilo: EstiloBotao = "primario", grande = false) {
  return `inline-flex items-center justify-center gap-2 rounded-xl px-4 font-semibold transition disabled:cursor-not-allowed ${
    grande ? "min-h-14 text-lg" : "min-h-11"
  } ${ESTILOS[estilo]}`;
}

export function Botao({ estilo = "primario", grande, className = "", ...props }: ComponentProps<"button"> & { estilo?: EstiloBotao; grande?: boolean }) {
  return <button className={`${classeBotao(estilo, grande)} ${className}`} {...props} />;
}

export function BotaoLink({ estilo = "primario", grande, className = "", ...props }: ComponentProps<typeof Link> & { estilo?: EstiloBotao; grande?: boolean }) {
  return <Link className={`${classeBotao(estilo, grande)} ${className}`} {...props} />;
}

export const classeCampo =
  "min-h-11 w-full rounded-xl border border-white/15 bg-white/5 px-3 text-base text-white outline-none placeholder:text-white/35 focus:border-amarelo/70 focus:ring-2 focus:ring-amarelo/20";

export function Campo({ rotulo, dica, className = "", ...props }: ComponentProps<"input"> & { rotulo: string; dica?: string }) {
  return (
    <label className={`block ${className}`}>
      <span className="mb-1 block text-sm font-medium text-white/75">{rotulo}</span>
      <input className={classeCampo} {...props} />
      {dica && <span className="mt-1 block text-xs text-white/50">{dica}</span>}
    </label>
  );
}

export function Selecao({ rotulo, children, className = "", ...props }: ComponentProps<"select"> & { rotulo: string }) {
  return (
    <label className={`block ${className}`}>
      <span className="mb-1 block text-sm font-medium text-white/75">{rotulo}</span>
      <select className={classeCampo} {...props}>
        {children}
      </select>
    </label>
  );
}

export function AreaTexto({ rotulo, className = "", ...props }: ComponentProps<"textarea"> & { rotulo: string }) {
  return (
    <label className={`block ${className}`}>
      <span className="mb-1 block text-sm font-medium text-white/75">{rotulo}</span>
      <textarea className={`${classeCampo} py-2`} rows={3} {...props} />
    </label>
  );
}

export function Etiqueta({ cor, children }: { cor: string; children: ReactNode }) {
  return <span className={`inline-block whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold ${cor}`}>{children}</span>;
}

export function Numero({ rotulo, valor, detalhe, destaque }: { rotulo: string; valor: ReactNode; detalhe?: ReactNode; destaque?: boolean }) {
  return (
    <Cartao className={destaque ? "bg-gradient-to-br from-amarelo/25 to-amarelo/5 ring-amarelo/60" : ""}>
      <div className="text-xs text-white/60">{rotulo}</div>
      <div className={`mt-1 whitespace-nowrap text-xl font-extrabold tabular-nums ${destaque ? "text-amarelo" : ""}`}>{valor}</div>
      {detalhe && <div className="mt-0.5 text-xs text-white/50">{detalhe}</div>}
    </Cartao>
  );
}

export function Aviso({ tipo = "info", children }: { tipo?: "info" | "erro" | "ok" | "alerta"; children: ReactNode }) {
  const cores = {
    info: "bg-sky-400/10 text-sky-200 ring-sky-400/30",
    erro: "bg-red-500/10 text-red-200 ring-red-500/40",
    ok: "bg-emerald-400/10 text-emerald-200 ring-emerald-400/30",
    alerta: "bg-amarelo/10 text-amarelo ring-amarelo/30",
  };
  return <div className={`rounded-xl px-4 py-3 text-sm ring-1 ${cores[tipo]}`}>{children}</div>;
}

export function Vazio({ children }: { children: ReactNode }) {
  return <p className="rounded-2xl border border-dashed border-white/15 p-6 text-center text-white/50">{children}</p>;
}

/** Abas por link (?filtro=...). */
export function Abas({ itens, ativo }: { itens: { valor: string; rotulo: string; href: string }[]; ativo: string }) {
  return (
    <nav className="-mx-4 mb-4 flex gap-2 overflow-x-auto px-4 pb-1">
      {itens.map((i) => (
        <Link
          key={i.valor}
          href={i.href}
          className={`whitespace-nowrap rounded-full px-3 py-1.5 text-sm font-medium ${
            i.valor === ativo ? "bg-amarelo/15 font-semibold text-amarelo ring-1 ring-amarelo/70" : "bg-white/5 text-white/70 ring-1 ring-white/10"
          }`}
        >
          {i.rotulo}
        </Link>
      ))}
    </nav>
  );
}
