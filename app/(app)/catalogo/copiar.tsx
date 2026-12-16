"use client";

import { useState } from "react";

export default function Copiar({ texto }: { texto: string }) {
  const [ok, setOk] = useState(false);
  return (
    <button
      type="button"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(texto);
          setOk(true);
          setTimeout(() => setOk(false), 2000);
        } catch {}
      }}
      className="flex min-h-12 items-center justify-center rounded-xl bg-white/5 px-3 font-semibold text-violet-200 ring-1 ring-violet-400/40"
    >
      {ok ? "Copiado ✓" : "Copiar link"}
    </button>
  );
}
