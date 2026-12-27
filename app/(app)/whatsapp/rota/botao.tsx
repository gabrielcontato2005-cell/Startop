"use client";

import { useFormStatus } from "react-dom";
import { Botao } from "@/components/ui";

export function BotaoEnviar({ quantos }: { quantos: number }) {
  const { pending } = useFormStatus();
  return <Botao disabled={pending || !quantos}>{pending ? "Enviando..." : `Enviar para ${quantos}`}</Botao>;
}
