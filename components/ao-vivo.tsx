"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

/** Selo "AO VIVO": recarrega os números a cada `segundos` enquanto a aba está aberta e visível. */
export default function AoVivo({ segundos = 60, atualizadoEm }: { segundos?: number; atualizadoEm: string }) {
  const router = useRouter();
  const [resta, setResta] = useState(segundos);

  useEffect(() => {
    const id = setInterval(() => {
      if (document.visibilityState !== "visible") return;
      setResta((r) => {
        if (r <= 1) {
          router.refresh();
          return segundos;
        }
        return r - 1;
      });
    }, 1000);
    const voltou = () => document.visibilityState === "visible" && router.refresh();
    document.addEventListener("visibilitychange", voltou);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", voltou);
    };
  }, [router, segundos]);

  const hora = new Date(atualizadoEm).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" });
  return (
    <button
      type="button"
      onClick={() => {
        router.refresh();
        setResta(segundos);
      }}
      className="flex shrink-0 items-center gap-2 whitespace-nowrap rounded-full bg-red-500/15 px-3 py-1.5 text-xs font-bold tracking-wider text-red-400 ring-1 ring-red-500/40"
      title="Atualizar agora"
    >
      <span className="relative flex h-2 w-2">
        <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-red-500 opacity-75" />
        <span className="relative inline-flex h-2 w-2 rounded-full bg-red-500" />
      </span>
      AO VIVO
      <span className="hidden font-medium text-red-300/70 sm:inline">
        {hora} · {resta}s
      </span>
    </button>
  );
}
