"use client";

import { useEffect, useState, useTransition } from "react";
import { testarPush } from "@/lib/avisos";
import { ativarPush, type ResultadoPush } from "@/lib/push-cliente";
import { tocarCampainha } from "./aviso-pedidos";

const MENSAGEM: Record<ResultadoPush, string> = {
  ok: "Apito ligado neste celular. Chegou pedido no catálogo, ele toca mesmo com a tela bloqueada.",
  negado: "O celular bloqueou as notificações. Libere em Ajustes › Notificações › StarTop e toque de novo.",
  instalar: "No iPhone, primeiro instale o sistema na tela inicial (passos acima) e abra pelo ícone. Depois toque aqui.",
  "sem-suporte": "Este navegador não recebe notificação. Use o Chrome (Android) ou o Safari instalado na tela (iPhone).",
  erro: "Não deu para ligar agora. Tente de novo em instantes.",
};

/** Liga o apito de pedido novo (push) neste aparelho e permite testar. */
export default function AtivarApito() {
  const [res, setRes] = useState<ResultadoPush | null>(null);
  const [testando, iniciar] = useTransition();
  const [ligando, setLigando] = useState(false);

  useEffect(() => {
    if ("Notification" in window && Notification.permission === "granted") void ativarPush(false).then(setRes);
  }, []);

  async function ligar() {
    setLigando(true);
    tocarCampainha(1); // o toque destrava o som do navegador
    setRes(await ativarPush());
    setLigando(false);
  }

  const ligado = res === "ok";
  return (
    <div>
      <div className="flex flex-wrap items-center gap-2">
        <div className="min-w-0 flex-1 basis-56">
          <div className="font-extrabold">{ligado ? "🔔 Apito de pedido ligado" : "🔔 Apito de pedido novo"}</div>
          {!ligado && <p className="text-sm text-white/60">Toca no celular da atendente na hora que o cliente pede pelo catálogo.</p>}
        </div>
        {ligado ? (
          <button
            onClick={() => iniciar(() => testarPush())}
            disabled={testando}
            className="min-h-10 rounded-xl bg-white/10 px-4 text-sm font-bold ring-1 ring-white/15 disabled:opacity-50"
          >
            {testando ? "Enviando…" : "Testar"}
          </button>
        ) : (
          <button onClick={ligar} disabled={ligando} className="min-h-11 grow rounded-xl bg-amarelo px-4 font-extrabold sm:grow-0 text-roxo-escuro disabled:opacity-60">
            {ligando ? "Ligando…" : "Ativar neste celular"}
          </button>
        )}
      </div>
      {res && res !== "ok" && <p className="mt-2 text-sm text-amber-200">{MENSAGEM[res]}</p>}
      {ligado && testando === false && <p className="mt-1 text-xs text-white/45">{MENSAGEM.ok}</p>}
    </div>
  );
}
