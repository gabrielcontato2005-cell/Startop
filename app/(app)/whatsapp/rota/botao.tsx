"use client";

import { useFormStatus } from "react-dom";
import { Botao } from "@/components/ui";

export function BotaoEnviar({ texto, enviando, estilo }: { texto: string; enviando: string; estilo?: "primario" | "secundario" }) {
  const { pending } = useFormStatus();
  return (
    <Botao disabled={pending} estilo={estilo}>
      {pending ? enviando : texto}
    </Botao>
  );
}
