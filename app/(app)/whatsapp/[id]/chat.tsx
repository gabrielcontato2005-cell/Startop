"use client";

import { useRouter } from "next/navigation";
import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Aviso, classeCampo } from "@/components/ui";
import { formatarDataHora } from "@/lib/regras/horario";
import { responderManual } from "../acoes";

export type Mensagem = { id: string; direcao: string; autor: string; tipo: string; texto: string | null; criado_em: string; status: string | null; erro: string | null; tem_midia: boolean };

/** Mensagem que acabou de ser escrita e ainda não voltou do servidor. */
type Saindo = { id: string; texto: string; criado_em: string; semRede: boolean };

const AUTOR: Record<string, string> = { robo: "🤖 Robô", equipe: "👤 Equipe", followup: "🔁 Follow-up", cliente: "" };
const STATUS: Record<string, string> = { read: "lida", delivered: "entregue", failed: "falhou", enviando: "enviando…" };
const CONFERIR_MS = 4000;

const Balao = memo(
  function Balao({ m }: { m: Mensagem }) {
    const saida = m.direcao === "saida";
    const foto = m.tem_midia && m.tipo === "image";
    const audio = m.tem_midia && m.tipo === "audio";
    return (
      <div className={`flex ${saida ? "justify-end" : "justify-start"}`}>
        <div
          className={`max-w-[85%] rounded-2xl px-3 py-2 text-[15px] ${saida ? (m.autor === "equipe" ? "bg-violet-600/40" : "bg-emerald-700/40") : "bg-white/[0.07]"}`}
        >
          {AUTOR[m.autor] && <div className="mb-0.5 text-[11px] font-semibold text-white/50">{AUTOR[m.autor]}</div>}
          {audio && <audio controls preload="none" src={`/whatsapp/midia/${m.id}`} className="my-1 h-11 w-64 max-w-full" />}
          {foto && (
            <a href={`/whatsapp/midia/${m.id}`} target="_blank" rel="noopener" className="my-1 block">
              {/* eslint-disable-next-line @next/next/no-img-element -- foto particular, exige login */}
              <img src={`/whatsapp/midia/${m.id}`} loading="lazy" alt="Foto do cliente (não carregou: pode ter expirado na Meta)" className="max-h-96 rounded-xl" />
            </a>
          )}
          {!(foto && (!m.texto || m.texto === "[foto]")) && <div className="whitespace-pre-wrap break-words">{m.texto || `[${m.tipo}]`}</div>}
          <div className="mt-0.5 text-right text-[11px] text-white/40">
            {formatarDataHora(m.criado_em)}
            {saida && m.status && ` · ${STATUS[m.status] ?? "enviada"}`}
          </div>
          {m.erro && <div className="mt-1 text-xs text-red-300">⚠️ {m.erro}</div>}
        </div>
      </div>
    );
  },
  (a, b) => a.m.id === b.m.id && a.m.status === b.m.status && a.m.erro === b.m.erro && a.m.texto === b.m.texto,
);

/** Mensagens e campo de resposta. A mensagem aparece na hora; o envio corre por trás e o campo fica livre para a próxima. */
export function Chat({ contatoId, mensagens, janelaAberta, assinatura, children }: { contatoId: string; mensagens: Mensagem[]; janelaAberta: boolean; assinatura: string; children?: ReactNode }) {
  const router = useRouter();
  const [saindo, setSaindo] = useState<Saindo[]>([]);
  const [erro, setErro] = useState<"janela" | "envio" | null>(null);
  const campo = useRef<HTMLTextAreaElement>(null);
  const vista = useRef(assinatura);

  useEffect(() => {
    vista.current = assinatura;
  }, [assinatura]);

  // pergunta se há novidade e só então recarrega
  useEffect(() => {
    let vivo = true;
    let ocupado = false;
    const conferir = async () => {
      if (ocupado || document.visibilityState !== "visible") return;
      ocupado = true;
      try {
        const r = await fetch(`/whatsapp/${contatoId}/novidade`, { cache: "no-store" });
        if (r.ok && !r.redirected) {
          const { assinatura: nova } = (await r.json()) as { assinatura: string };
          if (vivo && nova !== vista.current) router.refresh();
        }
      } catch {
        // sem internet: tenta de novo na próxima
      } finally {
        ocupado = false;
      }
    };
    const t = setInterval(conferir, CONFERIR_MS);
    document.addEventListener("visibilitychange", conferir);
    return () => {
      vivo = false;
      clearInterval(t);
      document.removeEventListener("visibilitychange", conferir);
    };
  }, [contatoId, router]);

  // abre na última mensagem e acompanha as novas, sem puxar a tela de quem está lendo as antigas
  const chegaram = new Set(mensagens.map((m) => m.id));
  const pendentes = saindo.filter((s) => !chegaram.has(s.id));
  const ultimo = pendentes.at(-1)?.id ?? mensagens.at(-1)?.id;
  const perto = useRef(true);
  useEffect(() => {
    const ver = () => {
      perto.current = document.documentElement.scrollHeight - window.scrollY - window.innerHeight < 200;
    };
    window.addEventListener("scroll", ver, { passive: true });
    return () => window.removeEventListener("scroll", ver);
  }, []);
  useLayoutEffect(() => {
    if (perto.current) window.scrollTo({ top: document.documentElement.scrollHeight });
  }, [ultimo]);

  const enviar = useCallback(
    async (m: Saindo) => {
      setErro(null);
      try {
        const r = await responderManual(contatoId, m.id, m.texto);
        if (r.erro) {
          setErro(r.erro);
          // devolve o texto para corrigir ou tentar de novo, se nada novo foi escrito
          if (campo.current && !campo.current.value) campo.current.value = m.texto;
        }
        router.refresh();
      } catch {
        // não sabemos se chegou: tentar de novo usa o mesmo id e não duplica
        setSaindo((l) => l.map((x) => (x.id === m.id ? { ...x, semRede: true } : x)));
      }
    },
    [contatoId, router],
  );

  const mandar = () => {
    const texto = campo.current?.value.trim();
    if (!campo.current || !texto) return;
    campo.current.value = "";
    campo.current.focus();
    perto.current = true;
    const m = { id: crypto.randomUUID(), texto, criado_em: new Date().toISOString(), semRede: false };
    setSaindo((l) => [...l, m]);
    void enviar(m);
  };

  return (
    <>
      <div className="mb-3 space-y-2">
        {mensagens.map((m) => (
          <Balao key={m.id} m={m} />
        ))}
        {pendentes.map((s) => (
          <div key={s.id}>
            <Balao m={{ id: s.id, direcao: "saida", autor: "equipe", tipo: "text", texto: s.texto, criado_em: s.criado_em, status: s.semRede ? "failed" : "enviando", erro: null, tem_midia: false }} />
            {s.semRede && (
              <button
                type="button"
                onClick={() => {
                  setSaindo((l) => l.map((x) => (x.id === s.id ? { ...x, semRede: false } : x)));
                  void enviar(s);
                }}
                className="ml-auto mt-1 block text-sm font-semibold text-amber-200"
              >
                Sem conexão. Tentar de novo
              </button>
            )}
          </div>
        ))}
      </div>

      {erro && (
        <div className="mb-2">
          <Aviso tipo="erro">
            {erro === "janela"
              ? "Passou de 24 h desde a última mensagem do cliente: a Meta só deixa mandar modelo aprovado. O follow-up diário faz isso sozinho."
              : "Não deu para enviar. Veja o erro na mensagem acima."}
          </Aviso>
        </div>
      )}
      {children}
      <div className="sticky bottom-24 rounded-2xl bg-roxo-escuro p-3 ring-1 ring-white/10 lg:bottom-4">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            mandar();
          }}
          className="flex items-end gap-2"
        >
          <textarea
            ref={campo}
            rows={2}
            aria-label="Mensagem"
            placeholder={janelaAberta ? "Responder como equipe (o robô pausa nesta conversa)" : "Mais de 24 h sem mensagem do cliente: só modelo aprovado"}
            className={`${classeCampo} py-2`}
            onKeyDown={(e) => {
              // no computador, Enter envia e Shift+Enter pula linha; no celular, Enter pula linha
              if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing || window.matchMedia("(pointer: coarse)").matches) return;
              e.preventDefault();
              if (!e.repeat) mandar();
            }}
          />
          <button className="min-h-11 rounded-xl bg-green-600 px-4 font-semibold text-white">Enviar</button>
        </form>
      </div>
    </>
  );
}
