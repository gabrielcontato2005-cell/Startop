"use client";

import { useActionState, useState } from "react";
import { useFormStatus } from "react-dom";
import { Aviso, Botao, classeCampo } from "@/components/ui";
import { formatarReais } from "@/lib/regras/dinheiro";
import { mudarStatus } from "./acoes";

function Enviar({ children, estilo = "primario", grande }: { children: React.ReactNode; estilo?: "primario" | "perigo" | "destaque" | "secundario"; grande?: boolean }) {
  const { pending } = useFormStatus();
  return (
    <Botao type="submit" estilo={estilo} grande={grande} disabled={pending} className="w-full">
      {pending ? "…" : children}
    </Botao>
  );
}

/** Botão de avançar etapa (usado na lista e no detalhe). */
export function BotaoAvancar({ id, status, rotulo, grande, forcavel, perguntarFiado, desconto = 0 }: {
  id: string; status: string; rotulo: string; grande?: boolean; forcavel?: boolean;
  /** pedido "novo" de loja cliente: na confirmação a equipe marca se é fiado (sem desconto) */
  perguntarFiado?: boolean;
  desconto?: number;
}) {
  const [estado, acao] = useActionState(mudarStatus, null);
  const [forcar, setForcar] = useState(false);
  const [fiado, setFiado] = useState(false);
  return (
    <form action={acao} className="space-y-2">
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="status" value={status} />
      {forcar && <input type="hidden" name="forcar" value="sim" />}
      {fiado && <input type="hidden" name="fiado" value="sim" />}
      {perguntarFiado && status === "confirmado" && (
        <label className={`flex items-start gap-2 rounded-xl px-3 py-2 text-sm ring-1 ${fiado ? "bg-orange-500/15 text-orange-200 ring-orange-400/40" : "bg-white/[0.04] text-white/75 ring-white/10"}`}>
          <input type="checkbox" checked={fiado} onChange={(e) => setFiado(e.target.checked)} className="mt-0.5 h-5 w-5 shrink-0" />
          <span>
            <b>Fiado</b> (paga depois, até 7 dias): sem desconto
            {desconto > 0 && <> · o total sobe {formatarReais(desconto)}</>}
          </span>
        </label>
      )}
      {estado?.erro && (
        <Aviso tipo="erro">
          {estado.erro}
          {forcavel && estado.erro.startsWith("Estoque insuficiente") && (
            <label className="mt-2 flex items-center gap-2 font-medium">
              <input type="checkbox" checked={forcar} onChange={(e) => setForcar(e.target.checked)} className="h-5 w-5" />
              Confirmar mesmo sem estoque
            </label>
          )}
        </Aviso>
      )}
      <Enviar estilo="destaque" grande={grande}>{rotulo}</Enviar>
    </form>
  );
}

export function Cancelar({ id, entregue }: { id: string; entregue: boolean }) {
  const [aberto, setAberto] = useState(false);
  const [estado, acao] = useActionState(mudarStatus, null);
  if (!aberto) {
    return (
      <button type="button" onClick={() => setAberto(true)} className="w-full py-2 text-sm font-medium text-red-400">
        {entregue ? "Registrar devolução / cancelar" : "Cancelar pedido"}
      </button>
    );
  }
  return (
    <form action={acao} className="space-y-2 rounded-2xl bg-red-500/10 p-4">
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="status" value="cancelado" />
      {estado?.erro && <Aviso tipo="erro">{estado.erro}</Aviso>}
      <p className="text-sm text-red-200">
        {entregue ? "As caixas voltam para o estoque." : "As caixas reservadas voltam para o estoque."}
      </p>
      <input name="motivo" required placeholder="Motivo" className={classeCampo} />
      <Enviar estilo="perigo">Confirmar cancelamento</Enviar>
    </form>
  );
}
