"use client";

import { useEffect, useMemo, useState } from "react";
import { formatarReais, lerReais } from "@/lib/regras/dinheiro";
import type { ItemCatalogo } from "./catalogo";

// "Calcule os seus lucros com nossas caixas": o cliente põe o tamanho do copo, quanto cobra e quanto gasta
// por copo; a caixa entra com o preço e os litros do catálogo. É estimativa com os números do próprio cliente.

const COPOS = [200, 300, 400, 500, 700] as const;

const campo =
  "min-h-11 w-full rounded-xl border border-white/15 bg-white/[0.06] px-3 text-base text-white placeholder:text-white/35 outline-none focus:border-amarelo/70";

export default function CalculadoraLucro({ itens }: { itens: ItemCatalogo[] }) {
  // uma opção por linha e tamanho (o preço é o mesmo entre os sabores da linha)
  const caixas = useMemo(() => {
    const m = new Map<string, { chave: string; nome: string; litros: number; preco: number }>();
    for (const i of itens) {
      if (i.categoria === "outros" || !i.tamanho_litros) continue;
      const chave = `${i.linha_id}-${i.tamanho_litros}`;
      const atual = m.get(chave);
      if (!atual || i.preco_centavos < atual.preco) {
        m.set(chave, { chave, nome: `${i.linha} · caixa ${i.tamanho_litros} L`, litros: Number(i.tamanho_litros), preco: i.preco_centavos });
      }
    }
    return [...m.values()];
  }, [itens]);

  const [aberto, setAberto] = useState(false);
  useEffect(() => {
    const abrir = () => window.location.hash === "#calculadora" && setAberto(true);
    abrir();
    window.addEventListener("hashchange", abrir);
    return () => window.removeEventListener("hashchange", abrir);
  }, []);
  const [escolha, setEscolha] = useState(caixas[0]?.chave ?? "");
  const [ml, setMl] = useState(300);
  const [precoTexto, setPrecoTexto] = useState("");
  const [gastoTexto, setGastoTexto] = useState("");

  const caixa = caixas.find((c) => c.chave === escolha) ?? caixas[0];
  if (!caixa) return null;

  const preco = lerReais(precoTexto);
  const gasto = lerReais(gastoTexto) ?? 0;
  const copos = ml > 0 ? Math.floor((caixa.litros * 1000) / ml) : 0;
  const pronto = preco != null && preco > 0 && copos > 0;
  const vendas = pronto ? preco * copos : 0;
  const gastos = caixa.preco + gasto * copos;
  const lucro = vendas - gastos;
  const porCopo = copos > 0 ? Math.round(lucro / copos) : 0;

  return (
    <section id="calculadora" className="mt-3 scroll-mt-40 rounded-2xl bg-gradient-to-br from-emerald-400/20 to-white/[0.04] p-4 ring-1 ring-emerald-400/40">
      <button type="button" onClick={() => setAberto((a) => !a)} className="flex w-full items-center justify-between gap-3 text-left">
        <span>
          <span className="block text-xs font-extrabold uppercase tracking-wide text-emerald-300">💰 Para a sua loja</span>
          <span className="block text-lg font-extrabold leading-snug">Calcule os seus lucros com nossas caixas</span>
        </span>
        <span className="shrink-0 rounded-full bg-white/10 px-3 py-1 text-sm font-bold">{aberto ? "Fechar" : "Abrir"}</span>
      </button>

      {aberto && (
        <div className="mt-4 space-y-4">
          <label className="block">
            <span className="mb-1 block text-sm font-bold text-white/85">1. Qual caixa?</span>
            <select value={caixa.chave} onChange={(e) => setEscolha(e.target.value)} className={campo}>
              {caixas.map((c) => (
                <option key={c.chave} value={c.chave} className="bg-[#2a0725]">
                  {c.nome} · {formatarReais(c.preco)}
                </option>
              ))}
            </select>
          </label>

          <div>
            <span className="mb-1 block text-sm font-bold text-white/85">2. Tamanho do copo que você vende</span>
            <div className="grid grid-cols-5 gap-2">
              {COPOS.map((c) => (
                <button key={c} type="button" onClick={() => setMl(c)}
                  className={`min-h-11 rounded-xl text-sm font-bold ${ml === c ? "bg-amarelo text-black" : "bg-white/[0.06] text-white/80 ring-1 ring-white/10"}`}>
                  {c} ml
                </button>
              ))}
            </div>
          </div>

          <label className="block">
            <span className="mb-1 block text-sm font-bold text-white/85">3. Por quanto você vende esse copo?</span>
            <input inputMode="decimal" placeholder="Ex.: 15,00" value={precoTexto} onChange={(e) => setPrecoTexto(e.target.value)} className={campo} />
          </label>

          <label className="block">
            <span className="mb-1 block text-sm font-bold text-white/85">4. Quanto gasta por copo com copo, tampa e acompanhamentos? (opcional)</span>
            <input inputMode="decimal" placeholder="Ex.: 3,00" value={gastoTexto} onChange={(e) => setGastoTexto(e.target.value)} className={campo} />
          </label>

          <div className="rounded-xl bg-black/25 p-3 text-sm">
            <Linha rotulo={`Uma caixa de ${caixa.litros} litros rende`} valor={`${copos} copos de ${ml} ml`} />
            {pronto ? (
              <>
                <Linha rotulo={`Você vende ${copos} copos por`} valor={formatarReais(vendas)} />
                <Linha rotulo="Custo da caixa" valor={`− ${formatarReais(caixa.preco)}`} />
                {gasto > 0 && <Linha rotulo={`Copo e acompanhamentos (${copos} × ${formatarReais(gasto)})`} valor={`− ${formatarReais(gasto * copos)}`} />}
                <div className="mt-2 flex items-baseline justify-between border-t border-white/10 pt-2">
                  <span className="font-bold">Sobra para você por caixa</span>
                  <b className={`text-2xl ${lucro >= 0 ? "text-emerald-300" : "text-red-300"}`}>{formatarReais(lucro)}</b>
                </div>
                <p className="mt-1 text-right text-xs text-white/60">{formatarReais(porCopo)} em cada copo</p>
                {lucro > 0 && (
                  <p className="mt-2 rounded-lg bg-emerald-400/15 p-2 text-center text-sm font-semibold text-emerald-200">
                    Com 10 caixas são {formatarReais(lucro * 10)} de lucro.
                  </p>
                )}
              </>
            ) : (
              <p className="mt-1 text-white/60">Coloque o preço do copo para ver quanto sobra.</p>
            )}
          </div>
          <p className="text-xs text-white/50">
            Conta aproximada, com os seus preços. O rendimento muda com a forma de servir; não entra aluguel, luz e funcionários.
          </p>
        </div>
      )}
    </section>
  );
}

function Linha({ rotulo, valor }: { rotulo: string; valor: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-0.5">
      <span className="text-white/70">{rotulo}</span>
      <b className="whitespace-nowrap">{valor}</b>
    </div>
  );
}
