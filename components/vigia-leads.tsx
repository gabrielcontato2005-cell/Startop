"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { estadoLeadsAoVivo, type EstadoLeads } from "@/lib/leads-ao-vivo";
import { tocarCampainha } from "./aviso-pedidos";

const INTERVALO_MS = 5000;
const CHAVE_SOM = "startop_som_leads";

/**
 * Olha o banco a cada 5 segundos. Quando entra lead novo, recarrega a tela (sem piscar),
 * toca um "ding-dong" e mostra o nome no topo por alguns segundos.
 */
export default function VigiaLeads() {
  const router = useRouter();
  const anterior = useRef<EstadoLeads | null>(null);
  const [som, setSom] = useState(true);
  const [novo, setNovo] = useState<EstadoLeads | null>(null);
  const [visto, setVisto] = useState(() => Date.now());
  const [agora, setAgora] = useState(() => Date.now());

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- preferência guardada no aparelho
    setSom(localStorage.getItem(CHAVE_SOM) !== "nao");
  }, []);

  useEffect(() => {
    let parado = false;
    async function olhar() {
      if (document.hidden) return;
      const e = await estadoLeadsAoVivo().catch(() => null);
      if (!e || parado) return;
      setVisto(Date.now());
      const a = anterior.current;
      anterior.current = e;
      if (!a || a.id === e.id) return;
      router.refresh();
      setNovo(e);
      if (localStorage.getItem(CHAVE_SOM) !== "nao") tocarCampainha(e.temperatura === "quente" ? 2 : 1);
      setTimeout(() => setNovo((n) => (n?.id === e.id ? null : n)), 12000);
    }
    void olhar();
    const id = setInterval(olhar, INTERVALO_MS);
    const relogio = setInterval(() => setAgora(Date.now()), 1000);
    const voltou = () => {
      if (!document.hidden) {
        void olhar();
        router.refresh();
      }
    };
    document.addEventListener("visibilitychange", voltou);
    // números da Meta (gasto, custo por lead) mudam sem lead novo: renova a cada 2 minutos
    const meta = setInterval(() => !document.hidden && router.refresh(), 120000);
    return () => {
      parado = true;
      clearInterval(id);
      clearInterval(relogio);
      clearInterval(meta);
      document.removeEventListener("visibilitychange", voltou);
    };
  }, [router]);

  const seg = Math.max(0, Math.round((agora - visto) / 1000));
  return (
    <>
      <div className="flex shrink-0 items-center gap-2">
        <span className="flex items-center gap-2 whitespace-nowrap rounded-full bg-red-500/15 px-3 py-1.5 text-xs font-bold tracking-wider text-red-400 ring-1 ring-red-500/40">
          <span className="relative flex h-2 w-2">
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-red-500 opacity-75" />
            <span className="relative inline-flex h-2 w-2 rounded-full bg-red-500" />
          </span>
          AO VIVO
          <span className="font-medium text-red-300/70">{seg <= 1 ? "agora" : `há ${seg}s`}</span>
        </span>
        <button
          type="button"
          onClick={() => {
            const liga = !som;
            setSom(liga);
            localStorage.setItem(CHAVE_SOM, liga ? "sim" : "nao");
            if (liga) tocarCampainha(1);
          }}
          className="rounded-full bg-white/5 px-3 py-1.5 text-xs font-semibold text-white/70 ring-1 ring-white/10"
          title={som ? "Desligar o som de lead novo" : "Ligar o som de lead novo"}
        >
          {som ? "🔔 Som ligado" : "🔕 Sem som"}
        </button>
      </div>
      {novo && (
        <div className="fixed inset-x-4 top-4 z-50 mx-auto max-w-md animate-bounce rounded-2xl bg-gradient-to-r from-amarelo to-amber-300 p-4 text-roxo-escuro shadow-2xl lg:top-6">
          <div className="text-xs font-black uppercase tracking-wider">{novo.temperatura === "quente" ? "🔥 Lead quente chegou!" : "Lead novo chegou!"}</div>
          <div className="truncate text-lg font-extrabold">{novo.nome}</div>
        </div>
      )}
    </>
  );
}
