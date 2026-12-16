"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

/** Recarrega o acompanhamento de tempos em tempos, para o cliente ver a etapa mudar sem tocar em nada. */
export default function Atualizar({ segundos }: { segundos: number }) {
  const router = useRouter();
  useEffect(() => {
    if (!segundos) return;
    const t = setInterval(() => router.refresh(), segundos * 1000);
    return () => clearInterval(t);
  }, [router, segundos]);
  return null;
}
