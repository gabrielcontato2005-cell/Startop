"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

// Banner que passa sozinho (estilo vitrine de app de compras): arrasta para o lado, pausa quando o cliente toca.
export default function Carrossel({ slides, intervalo = 4500 }: { slides: ReactNode[]; intervalo?: number }) {
  const trilho = useRef<HTMLDivElement>(null);
  const [atual, setAtual] = useState(0);
  const pausado = useRef(false);
  const retomar = useRef<ReturnType<typeof setTimeout> | null>(null);

  // qual slide está na tela (pelo scroll, vale para o arrasto do dedo também)
  useEffect(() => {
    const el = trilho.current;
    if (!el) return;
    const aoRolar = () => setAtual(Math.round(el.scrollLeft / Math.max(1, el.clientWidth)));
    el.addEventListener("scroll", aoRolar, { passive: true });
    return () => el.removeEventListener("scroll", aoRolar);
  }, []);

  useEffect(() => {
    if (slides.length < 2) return;
    const id = setInterval(() => {
      const el = trilho.current;
      if (!el || pausado.current || document.hidden) return;
      const prox = (Math.round(el.scrollLeft / el.clientWidth) + 1) % slides.length;
      el.scrollTo({ left: prox * el.clientWidth, behavior: "smooth" });
    }, intervalo);
    return () => clearInterval(id);
  }, [slides.length, intervalo]);

  const pausar = () => {
    pausado.current = true;
    if (retomar.current) clearTimeout(retomar.current);
    retomar.current = setTimeout(() => (pausado.current = false), 8000);
  };

  const ir = (i: number) => {
    pausar();
    const el = trilho.current;
    if (el) el.scrollTo({ left: i * el.clientWidth, behavior: "smooth" });
  };

  return (
    <div className="relative">
      <div
        ref={trilho}
        onPointerDown={pausar}
        onTouchStart={pausar}
        className="flex snap-x snap-mandatory overflow-x-auto rounded-3xl [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {slides.map((s, i) => (
          <div key={i} className="w-full shrink-0 snap-center" aria-hidden={i !== atual}>
            {s}
          </div>
        ))}
      </div>
      {slides.length > 1 && (
        <div className="mt-2 flex justify-center gap-1.5">
          {slides.map((_, i) => (
            <button
              key={i}
              type="button"
              onClick={() => ir(i)}
              aria-label={`Ver banner ${i + 1}`}
              className={`h-2 rounded-full transition-all ${i === atual ? "w-6 bg-amarelo" : "w-2 bg-white/30"}`}
            />
          ))}
        </div>
      )}
    </div>
  );
}
