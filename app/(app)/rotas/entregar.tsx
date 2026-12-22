"use client";

import { useActionState } from "react";
import { Aviso, Botao, classeCampo } from "@/components/ui";
import { formatarReais } from "@/lib/regras/dinheiro";
import { entregarEReceber } from "./acoes";

/** Na porta do cliente: um toque dá baixa na entrega e no dinheiro. Sem receber, fica como "a receber". */
export function EntregarReceber({ id, valor, forma }: { id: string; valor: number; forma: string }) {
  const [estado, acao, enviando] = useActionState(entregarEReceber, null);
  return (
    <form action={acao} className="space-y-2">
      <input type="hidden" name="id" value={id} />
      {estado?.erro && <Aviso tipo="erro">{estado.erro}</Aviso>}
      <div className="grid gap-2 sm:grid-cols-[10rem_1fr]">
        <select name="forma" defaultValue={forma} aria-label="Como o cliente pagou" className={classeCampo}>
          <option value="pix">Pix</option>
          <option value="dinheiro">Dinheiro</option>
          <option value="cartao_credito">Cartão</option>
        </select>
        <Botao type="submit" name="recebeu" value="sim" estilo="destaque" disabled={enviando}>
          {enviando ? "…" : `Entregue e recebi ${formatarReais(valor)}`}
        </Botao>
      </div>
      <button type="submit" name="recebeu" value="nao" disabled={enviando} className="min-h-10 w-full text-sm text-white/60 underline underline-offset-2">
        Entregue, mas o cliente ainda não pagou
      </button>
    </form>
  );
}
