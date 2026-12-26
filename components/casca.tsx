"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import type { Perfil } from "@/lib/sessao";
import AvisoPedidos from "./aviso-pedidos";

// Molde escuro da StarTop em todas as telas do sistema: fundo roxo e, no computador, menu lateral.
// A Sala de tráfego tem o próprio menu lateral (atalhos da página), então aqui ela só ganha o fundo.

type ItemMenu = { href: string; nome: string; icone: string; so?: Perfil[] };

const MENU: ItemMenu[] = [
  { href: "/", nome: "Início", icone: "◉" },
  { href: "/pedidos", nome: "Pedidos", icone: "▤" },
  { href: "/pedidos/novo", nome: "Novo pedido", icone: "+", so: ["dono", "atendente"] },
  { href: "/whatsapp", nome: "Robô do WhatsApp", icone: "🤖", so: ["dono", "atendente"] },
  { href: "/clientes", nome: "Clientes", icone: "👥", so: ["dono", "atendente"] },
  { href: "/separacao", nome: "Separação", icone: "📦" },
  { href: "/rotas", nome: "Rotas do dia", icone: "🗺️" },
  { href: "/estoque", nome: "Estoque", icone: "▦", so: ["dono", "atendente"] },
  { href: "/relatorios", nome: "Relatórios", icone: "📈", so: ["dono"] },
  { href: "/trafego", nome: "Sala de tráfego", icone: "▶", so: ["dono"] },
  { href: "/leads-atacado", nome: "Leads do atacado", icone: "🔥", so: ["dono"] },
  { href: "/produtos", nome: "Produtos e preços", icone: "🏷️", so: ["dono"] },
  { href: "/configuracoes", nome: "Configurações", icone: "⚙", so: ["dono"] },
  { href: "/mais", nome: "Mais", icone: "☰" },
];

/** Item ativo: o de caminho mais longo que bate (assim /pedidos/novo não acende Pedidos). */
function ativoDe(caminho: string, itens: ItemMenu[]) {
  const bate = itens.filter((m) => (m.href === "/" ? caminho === "/" : caminho === m.href || caminho.startsWith(`${m.href}/`)));
  return bate.sort((a, b) => b.href.length - a.href.length)[0]?.href;
}

export default function Casca({ perfil, children }: { perfil: Perfil; children: ReactNode }) {
  const caminho = usePathname();
  const fundo = "min-h-dvh bg-[radial-gradient(ellipse_at_top_right,#3a1450_0%,#1a0822_45%,#0e0513_100%)] text-white [color-scheme:dark]";
  const aviso = perfil !== "entregador" ? <AvisoPedidos /> : null;
  if (caminho.startsWith("/trafego"))
    return (
      <div className={fundo}>
        {children}
        {aviso}
      </div>
    );
  const itens = MENU.filter((m) => !m.so || m.so.includes(perfil));
  const ativo = ativoDe(caminho, itens);
  return (
    <div className={fundo}>
      <div className="mx-auto flex w-full max-w-[90rem]">
        <aside className="sticky top-0 hidden h-dvh w-60 shrink-0 flex-col overflow-y-auto border-r border-white/5 bg-black/20 px-4 py-6 lg:flex">
          <Link href="/" className="mb-8 block px-2">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/atacado/logo-startop.png" alt="StarTop" className="h-11 w-auto" />
            <span className="mt-1 block whitespace-nowrap text-[10px] font-bold tracking-[0.12em] text-amarelo">DISTRIBUIDORA · ATACADO</span>
          </Link>
          <nav className="space-y-1 text-sm">
            {itens.map((m) => {
              const sel = m.href === ativo;
              return (
                <Link
                  key={m.href}
                  href={m.href}
                  className={`flex items-center gap-3 rounded-xl px-3 py-2.5 ${sel ? "bg-violet-500/20 font-semibold text-white ring-1 ring-violet-400/30" : "text-white/60 hover:bg-white/5 hover:text-white"}`}
                >
                  <span className="w-5 text-center">{m.icone}</span>
                  {m.nome}
                  {sel && <span className="ml-auto h-1.5 w-1.5 rounded-full bg-amarelo" />}
                </Link>
              );
            })}
          </nav>
        </aside>
        <div className="min-w-0 flex-1">{children}</div>
      </div>
      {aviso}
    </div>
  );
}
