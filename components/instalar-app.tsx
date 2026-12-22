"use client";

import { useEffect, useState } from "react";
import { ehIphone, instalado } from "@/lib/push-cliente";

// O Android avisa uma vez que o site pode ser instalado: guardamos o aviso para o botão "Instalar".
type AvisoInstalar = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> };
let avisoGuardado: AvisoInstalar | null = null;
if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    avisoGuardado = e as AvisoInstalar;
  });
}

type Props = {
  /** cliente: catálogo de pedidos. equipe: o sistema. */
  publico: "cliente" | "equipe";
  /** some depois de fechado (fica guardado no aparelho) */
  fechavel?: boolean;
  /** algo a mais embaixo dos passos, como o botão de ativar o apito */
  children?: React.ReactNode;
  /** começa como uma linha só ("Ver como"), para não empurrar o catálogo para baixo */
  compacto?: boolean;
};

const TEXTO = {
  cliente: {
    titulo: "Tenha o catálogo na tela do celular",
    sub: "Vira um ícone \"StarTop Pedir\", igual a um app: abre direto aqui para pedir e acompanhar a entrega.",
  },
  equipe: {
    titulo: "Instale o sistema no celular",
    sub: "Vira o ícone \"StarTop\" na tela inicial, abre em tela cheia e é por ele que o pedido novo apita.",
  },
} as const;

/** Card que ensina a pôr o site na tela inicial (iPhone e Android). Some sozinho quando já está instalado. */
export default function InstalarApp({ publico, fechavel = true, children, compacto = false }: Props) {
  const [expandido, setExpandido] = useState(!compacto);
  const [estado, setEstado] = useState<{ iphone: boolean; pronto: boolean; fechado: boolean } | null>(null);
  const [podeInstalar, setPodeInstalar] = useState(false);
  const chave = `startop_instalar_${publico}`;

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- depende do aparelho, só existe no navegador
    setEstado({ iphone: ehIphone(), pronto: instalado(), fechado: fechavel && localStorage.getItem(chave) === "fechado" });
    setPodeInstalar(Boolean(avisoGuardado));
    const pegar = () => setPodeInstalar(true);
    window.addEventListener("beforeinstallprompt", pegar);
    return () => window.removeEventListener("beforeinstallprompt", pegar);
  }, [chave, fechavel]);

  if (!estado) return null;
  const t = TEXTO[publico];

  async function instalar() {
    if (!avisoGuardado) return;
    await avisoGuardado.prompt();
    const r = await avisoGuardado.userChoice;
    if (r.outcome === "accepted") setEstado((e) => (e ? { ...e, pronto: true } : e));
    avisoGuardado = null;
    setPodeInstalar(false);
  }

  function fechar() {
    localStorage.setItem(chave, "fechado");
    setEstado((e) => (e ? { ...e, fechado: true } : e));
  }

  // já instalado (ou card fechado): para o cliente some; para a equipe sobra só o que vem em children (o apito)
  if (estado.pronto || estado.fechado) {
    if (publico === "cliente" || !children) return null;
    return <div className="rounded-2xl bg-white/[0.05] p-4 ring-1 ring-white/10">{children}</div>;
  }

  if (!expandido) {
    return (
      <div className="flex items-center gap-3 rounded-2xl bg-gradient-to-br from-violet-500/20 to-amarelo/10 p-2.5 ring-1 ring-amarelo/30">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={publico === "cliente" ? "/pedir/icone-marca-192.png" : "/icone-marca-192.png"} alt="" className="h-9 w-9 shrink-0 rounded-lg" />
        <button onClick={() => (podeInstalar ? instalar() : setExpandido(true))} className="min-w-0 flex-1 text-left text-sm leading-tight">
          <b>📲 {t.titulo}</b>
          <span className="block text-xs font-bold text-amarelo">{podeInstalar ? "Instalar agora ›" : "Ver como, em 3 toques ›"}</span>
        </button>
        {fechavel && (
          <button onClick={fechar} className="h-8 w-8 shrink-0 rounded-full text-white/50" aria-label="Fechar">
            ✕
          </button>
        )}
      </div>
    );
  }

  return (
    <section className="relative rounded-2xl bg-gradient-to-br from-violet-500/20 to-amarelo/10 p-4 ring-1 ring-amarelo/30">
      {fechavel && (
        <button onClick={fechar} className="absolute right-2 top-2 h-8 w-8 rounded-full text-white/50" aria-label="Fechar">
          ✕
        </button>
      )}
      <div className="flex gap-3 pr-6">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={publico === "cliente" ? "/pedir/icone-marca-192.png" : "/icone-marca-192.png"} alt="" className="h-12 w-12 shrink-0 rounded-xl shadow" />
        <div>
          <div className="font-extrabold">📲 {t.titulo}</div>
          <p className="text-sm text-white/65">{t.sub}</p>
        </div>
      </div>

      {podeInstalar ? (
        <button onClick={instalar} className="mt-3 min-h-11 w-full rounded-xl bg-amarelo font-extrabold text-roxo-escuro">
          Instalar agora
        </button>
      ) : estado.iphone ? (
        <ol className="mt-3 space-y-2 text-sm">
          <Passo n={1}>
            Abra este link no <b>Safari</b> (no Instagram ou WhatsApp, toque em ⋯ e “Abrir no navegador”).
          </Passo>
          <Passo n={2}>
            Toque em <b>Compartilhar</b> <IconeCompartilhar /> na barra de baixo (ou em ⋯ e depois Compartilhar).
          </Passo>
          <Passo n={3}>
            Role e toque em <b>Adicionar à Tela de Início</b> ➕ e depois em <b>Adicionar</b>.
          </Passo>
        </ol>
      ) : (
        <ol className="mt-3 space-y-2 text-sm">
          <Passo n={1}>
            Abra este link no <b>Chrome</b>.
          </Passo>
          <Passo n={2}>
            Toque nos <b>⋮</b> três pontinhos, lá em cima à direita.
          </Passo>
          <Passo n={3}>
            Toque em <b>Instalar app</b> (ou <b>Adicionar à tela inicial</b>) e confirme.
          </Passo>
        </ol>
      )}
      {children && <div className="mt-4 border-t border-white/10 pt-4">{children}</div>}
    </section>
  );
}

function Passo({ n, children }: { n: number; children: React.ReactNode }) {
  return (
    <li className="flex gap-2.5">
      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-amarelo text-xs font-extrabold text-roxo-escuro">{n}</span>
      <span className="text-white/85">{children}</span>
    </li>
  );
}

function IconeCompartilhar() {
  return (
    <svg viewBox="0 0 24 24" className="inline h-4 w-4 -translate-y-0.5 text-sky-300" fill="none" stroke="currentColor" strokeWidth={2} aria-hidden>
      <path d="M12 3v12M8 7l4-4 4 4M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
