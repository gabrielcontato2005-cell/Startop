"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { estadoAvisos, type EstadoAvisos } from "@/lib/avisos";
import { ativarPush } from "@/lib/push-cliente";

const INTERVALO_MS = 15000;
const CHAVE_SOM = "startop_som_pedidos";

let contexto: AudioContext | null = null;

function audio(): AudioContext | null {
  if (typeof window === "undefined") return null;
  const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  contexto ??= new Ctor();
  return contexto;
}

/** Toque de campainha (três "ding-dong"), feito no próprio navegador: não precisa de arquivo de som. */
export function tocarCampainha(vezes = 3) {
  const ctx = audio();
  if (!ctx) return;
  void ctx.resume();
  const inicio = ctx.currentTime + 0.05;
  for (let v = 0; v < vezes; v++) {
    [
      [1318.5, 0],
      [987.8, 0.28],
    ].forEach(([freq, atraso]) => {
      const t = inicio + v * 0.9 + atraso;
      const osc = ctx.createOscillator();
      const ganho = ctx.createGain();
      osc.type = "sine";
      osc.frequency.value = freq;
      ganho.gain.setValueAtTime(0.0001, t);
      ganho.gain.exponentialRampToValueAtTime(0.6, t + 0.02);
      ganho.gain.exponentialRampToValueAtTime(0.0001, t + 0.7);
      osc.connect(ganho).connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.75);
    });
  }
  navigator.vibrate?.([300, 150, 300, 150, 300]);
}

type Alerta = { texto: string; id: string | null };

/**
 * Fica de olho nos pedidos do catálogo: quando chega pedido novo ou o cliente altera um pedido,
 * toca a campainha, mostra um aviso na tela e (se permitido) uma notificação do celular.
 */
export default function AvisoPedidos() {
  // na conversa do WhatsApp o sino sobe para não ficar em cima do botão Enviar
  const conversa = /^\/whatsapp\/[0-9a-f-]{36}$/.test(usePathname());
  const router = useRouter();
  const [som, setSom] = useState<boolean | null>(null);
  const [alerta, setAlerta] = useState<Alerta | null>(null);
  const anterior = useRef<EstadoAvisos | null>(null);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- preferência guardada no aparelho
    setSom(localStorage.getItem(CHAVE_SOM) !== "nao");
    // o navegador só libera som depois de um toque na tela: o primeiro toque destrava a campainha
    const destravar = () => void audio()?.resume();
    window.addEventListener("pointerdown", destravar, { once: true });
    // quem já deu permissão: renova a inscrição do push deste aparelho em silêncio
    if ("Notification" in window && Notification.permission === "granted" && localStorage.getItem(CHAVE_SOM) !== "nao") void ativarPush(false);
    return () => window.removeEventListener("pointerdown", destravar);
  }, []);

  useEffect(() => {
    let parado = false;
    async function olhar() {
      if (document.hidden && !("Notification" in window && Notification.permission === "granted")) return;
      const e = await estadoAvisos().catch(() => null);
      if (!e || parado) return;
      const a = anterior.current;
      anterior.current = e;
      if (!a) return;
      let texto = "";
      if (e.ultimoNumero > a.ultimoNumero) texto = `Pedido novo pelo catálogo${e.loja ? `: ${e.loja}` : ""}`;
      else if (e.ultimaAlteracao && e.ultimaAlteracao !== a.ultimaAlteracao) texto = `Cliente alterou o pedido${e.loja ? `: ${e.loja}` : ""}`;
      if (!texto) return;
      setAlerta({ texto, id: e.id });
      if (localStorage.getItem(CHAVE_SOM) !== "nao") tocarCampainha();
      if ("Notification" in window && Notification.permission === "granted") {
        try {
          new Notification("StarTop · " + texto, { body: "Toque para abrir e confirmar.", icon: "/icone-marca-192.png", tag: "pedido-catalogo" });
        } catch {
          // alguns celulares só mostram notificação pelo service worker
        }
      }
      router.refresh();
    }
    void olhar();
    const t = setInterval(olhar, INTERVALO_MS);
    return () => {
      parado = true;
      clearInterval(t);
    };
  }, [router]);

  function alternarSom() {
    const novo = !som;
    setSom(novo);
    localStorage.setItem(CHAVE_SOM, novo ? "sim" : "nao");
    if (novo) {
      tocarCampainha(1);
      void ativarPush();
    }
  }

  return (
    <>
      {som !== null && (
        <button
          onClick={alternarSom}
          className={`fixed ${conversa ? "bottom-56" : "bottom-40"} right-3 z-40 flex h-11 w-11 items-center justify-center rounded-full bg-black/60 text-lg ring-1 ring-white/15 backdrop-blur lg:bottom-5 lg:right-5`}
          aria-label={som ? "Desligar som de pedido novo" : "Ligar som de pedido novo"}
          title={som ? "Som de pedido novo ligado (toque para testar/desligar)" : "Som de pedido novo desligado"}
        >
          {som ? "🔔" : "🔕"}
        </button>
      )}
      {alerta && (
        <div className="fixed inset-x-3 top-3 z-50 mx-auto max-w-md animate-bounce rounded-2xl bg-gradient-to-br from-amarelo to-laranja p-4 text-roxo-escuro shadow-2xl shadow-black/50 [animation-iteration-count:3]">
          <div className="flex items-start gap-3">
            <span className="text-2xl">🛎️</span>
            <div className="min-w-0 flex-1">
              <div className="font-extrabold">{alerta.texto}</div>
              <div className="mt-2 flex gap-2">
                <Link
                  href={alerta.id ? `/pedidos/${alerta.id}` : "/pedidos?filtro=novos"}
                  onClick={() => setAlerta(null)}
                  className="rounded-lg bg-roxo-escuro px-3 py-1.5 text-sm font-bold text-white"
                >
                  Abrir pedido
                </Link>
                <button onClick={() => setAlerta(null)} className="rounded-lg px-3 py-1.5 text-sm font-bold">
                  Fechar
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
