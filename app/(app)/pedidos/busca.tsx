"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { classeCampo } from "@/components/ui";

/** Procura enquanto a pessoa digita. Sem JavaScript, funciona com Enter. */
export function BuscaPedidos({ inicial, data, filtro }: { inicial: string; data: string; filtro: string }) {
  const router = useRouter();
  const [texto, setTexto] = useState(inicial);
  // "Limpar busca" ou o menu mudaram o endereço por fora: o campo acompanha
  const [visto, setVisto] = useState(inicial);
  const [enviado, setEnviado] = useState(inicial);
  if (inicial !== visto) {
    setVisto(inicial);
    if (inicial !== enviado) {
      setEnviado(inicial);
      setTexto(inicial);
    }
  }
  const [carregando, iniciar] = useTransition();
  const espera = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(espera.current), []);

  const procurar = (t: string) => {
    clearTimeout(espera.current);
    setEnviado(t.trim());
    const q = new URLSearchParams({ data, filtro });
    if (t.trim()) q.set("q", t.trim());
    iniciar(() => router.replace(`/pedidos?${q}`, { scroll: false }));
  };

  return (
    <form
      role="search"
      className="mb-3"
      onSubmit={(e) => {
        e.preventDefault();
        procurar(texto);
      }}
    >
      <input type="hidden" name="data" value={data} />
      <input type="hidden" name="filtro" value={filtro} />
      <input
        type="search"
        name="q"
        value={texto}
        onChange={(e) => {
          const t = e.target.value;
          setTexto(t);
          clearTimeout(espera.current);
          espera.current = setTimeout(() => procurar(t), 350);
        }}
        placeholder="🔎 Nome do cliente, telefone ou nº do pedido"
        aria-label="Procurar pedido"
        autoComplete="off"
        enterKeyHint="search"
        className={`${classeCampo} ${carregando ? "opacity-70" : ""}`}
      />
    </form>
  );
}
