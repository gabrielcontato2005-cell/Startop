"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { configAtacado } from "@/lib/leads-config";
import { CAMPOS_ORIGEM } from "@/lib/regras/lead";
import { perguntasVisiveisAtacado, type CampoAtacado, type RespostasAtacado } from "@/lib/regras/lead-atacado";
import { linkWhatsapp } from "@/lib/regras/telefone";
import { enviarLeadAtacado, registrarCliqueWhatsappAtacado, registrarEtapaAtacado, type ResultadoLeadAtacado } from "./acoes";

type Fbq = (acao: string, evento: string, dados?: Record<string, unknown>, opcoes?: { eventID: string }) => void;
const fbq: Fbq = (...args) => (window as unknown as { fbq?: Fbq }).fbq?.(...args);

const CHAVE_ORIGEM = "startop_origem";
const VALIDADE_ORIGEM_MS = 30 * 24 * 3600 * 1000;

/** Primeiro toque: se o link atual não traz campanha, usa a que ficou guardada da primeira visita (até 30 dias). */
function origemDaVisita(): string {
  const atual = new URLSearchParams(window.location.search);
  const temCampanha = CAMPOS_ORIGEM.some((c) => c !== "ref" && atual.get(c));
  try {
    if (temCampanha) {
      localStorage.setItem(CHAVE_ORIGEM, JSON.stringify({ busca: atual.toString(), em: Date.now() }));
      return atual.toString();
    }
    const salvo = JSON.parse(localStorage.getItem(CHAVE_ORIGEM) ?? "null") as { busca: string; em: number } | null;
    if (salvo && Date.now() - salvo.em < VALIDADE_ORIGEM_MS) {
      const junto = new URLSearchParams(salvo.busca);
      if (atual.get("ref")) junto.set("ref", atual.get("ref")!);
      return junto.toString();
    }
  } catch {
    // navegador sem localStorage (aba anônima antiga): segue só com o link atual
  }
  return atual.toString();
}

/** Hora em que a pessoa começou (anti-robô) e id do evento, o mesmo no pixel e na API de Conversões. */
function novoInicio() {
  const inicio = Date.now();
  const eventoId = typeof crypto.randomUUID === "function" ? crypto.randomUUID() : `${inicio}-${Math.random().toString(36).slice(2, 12)}`;
  return { inicio, eventoId };
}

const cookie = (nome: string) => document.cookie.match(new RegExp(`(?:^|; )${nome}=([^;]*)`))?.[1] ?? "";

function mascaraWhatsapp(v: string) {
  const d = v.replace(/\D/g, "").slice(0, 11);
  if (d.length <= 2) return d.length ? `(${d}` : "";
  if (d.length <= 7) return `(${d.slice(0, 2)}) ${d.slice(2)}`;
  return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
}

type Sucesso = Extract<ResultadoLeadAtacado, { ok: true }> & { eventoId: string };

type Etapa = { tipo: "intro" } | { tipo: "nome" } | { tipo: "pergunta"; id: CampoAtacado } | { tipo: "contato" };

export default function FormularioAtacado() {
  const [indice, setIndice] = useState(0);
  const [nome, setNome] = useState("");
  const [respostas, setRespostas] = useState<RespostasAtacado>({});
  const [contato, setContato] = useState({ whatsapp: "", instagram: "", cidade: "", armadilha: "" });
  const [erro, setErro] = useState<string | null>(null);
  const [resultado, setResultado] = useState<Sucesso | null>(null);
  const [enviando, iniciarEnvio] = useTransition();
  const inicio = useRef(0);
  const eventoId = useRef("");

  const perguntas = useMemo(() => perguntasVisiveisAtacado(respostas), [respostas]);
  const etapas: Etapa[] = useMemo(
    () => [{ tipo: "intro" }, { tipo: "nome" }, ...perguntas.map((p) => ({ tipo: "pergunta" as const, id: p.id })), { tipo: "contato" }],
    [perguntas],
  );
  // mudar o perfil encurta ou alonga a lista de perguntas: o índice nunca passa da última etapa
  const total = useRef(etapas.length);
  useEffect(() => {
    total.current = etapas.length;
  }, [etapas.length]);
  const atual = Math.min(indice, etapas.length - 1);
  const etapa = etapas[atual];
  const progresso = atual <= 0 ? 0 : Math.round((atual / (etapas.length - 1)) * 100);
  const primeiroNome = nome.trim().split(/\s+/)[0] ?? "";

  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [atual, resultado]);

  // funil: avisa o servidor a cada pergunta que a pessoa abre (sem nome nem contato), para ver onde desistem
  const chaveEtapa = etapa.tipo === "pergunta" ? etapa.id : etapa.tipo;
  useEffect(() => {
    if (chaveEtapa === "intro" || !eventoId.current) return;
    void registrarEtapaAtacado(eventoId.current, chaveEtapa, atual, origemDaVisita()).catch(() => {});
  }, [chaveEtapa, atual]);

  const avancar = () => {
    setErro(null);
    setIndice((i) => Math.min(i + 1, total.current - 1));
  };
  const voltar = () => {
    setErro(null);
    setIndice((i) => Math.max(Math.min(i, total.current - 1) - 1, 0));
  };

  function comecar() {
    const n = novoInicio();
    inicio.current = n.inicio;
    eventoId.current = n.eventoId;
    fbq("trackCustom", "IniciouFormulario");
    avancar();
  }

  function escolher(id: CampoAtacado, valor: string, multipla?: boolean) {
    if (multipla) {
      setRespostas((r) => {
        const atual = Array.isArray(r[id]) ? (r[id] as string[]) : [];
        // ex.: "não tenho fornecedor" não combina com as outras opções
        const exclusivos = perguntas.find((p) => p.id === id)?.exclusivas ?? [];
        let nova = atual.includes(valor) ? atual.filter((v) => v !== valor) : [...atual, valor];
        if (exclusivos.includes(valor) && !atual.includes(valor)) nova = [valor];
        else nova = nova.filter((v) => v === valor || !exclusivos.includes(v));
        return { ...r, [id]: nova };
      });
      return;
    }
    setRespostas((r) => ({ ...r, [id]: valor }));
    // resposta única avança sozinha, depois de mostrar a escolha marcada
    setTimeout(avancar, 180);
  }

  function enviar(e: React.FormEvent) {
    e.preventDefault();
    setErro(null);
    iniciarEnvio(async () => {
      const r = await enviarLeadAtacado({
        nome,
        whatsapp: contato.whatsapp,
        instagram: contato.instagram,
        cidade: contato.cidade,
        respostas,
        busca: origemDaVisita(),
        pagina: window.location.href.slice(0, 500),
        referencia: document.referrer.slice(0, 500),
        eventoId: eventoId.current,
        inicio: inicio.current,
        armadilha: contato.armadilha,
        fbp: cookie("_fbp"),
        fbc: cookie("_fbc"),
      }).catch(() => ({ ok: false as const, erro: "Sem conexão. Confira a internet e tente de novo." }));
      if (!r.ok) {
        setErro(r.erro);
        return;
      }
      const dados = { temperatura: r.temperatura };
      fbq("track", "Lead", dados, { eventID: eventoId.current });
      if (r.qualificado) fbq("trackCustom", "LeadQualificado", dados, { eventID: `${eventoId.current}-q` });
      setResultado({ ...r, eventoId: eventoId.current });
    });
  }

  if (resultado) return <TelaResultado resultado={resultado} nome={primeiroNome} />;

  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-xl flex-col px-5 pb-10 pt-[max(1.25rem,env(safe-area-inset-top))]">
      <header className="mb-8 flex items-center gap-3">
        {atual > 0 ? (
          <button onClick={voltar} className="-ml-2 rounded-full p-2 text-2xl leading-none text-white/60 hover:text-white" aria-label="Voltar">
            ‹
          </button>
        ) : null}
        <Marca />
        {atual > 0 && (
          <div className="ml-auto h-1.5 w-32 overflow-hidden rounded-full bg-white/10" role="progressbar" aria-valuenow={progresso} aria-valuemin={0} aria-valuemax={100}>
            <div className="h-full rounded-full bg-amarelo transition-all duration-300" style={{ width: `${progresso}%` }} />
          </div>
        )}
      </header>

      {etapa.tipo === "intro" && (
        <main className="flex flex-1 flex-col justify-center">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/atacado/linha-acai.jpg"
            alt="Caixas de 10 litros de Açaí Premium StarTop: mesclados, gourmet e tradicionais"
            className="mb-6 aspect-[4/3] w-full rounded-3xl object-cover object-[50%_70%] shadow-2xl shadow-black/40 ring-1 ring-white/10"
          />
          <div className="mb-4 flex flex-wrap items-center gap-2 text-xs font-bold uppercase tracking-widest">
            <span className="text-amarelo">Atacado direto da distribuidora · Costa Verde</span>
            <span className="rounded-full bg-amarelo px-3 py-1 text-black">🚚 Entrega em 24 horas</span>
          </div>
          <h1 className="text-4xl font-extrabold leading-tight tracking-tight sm:text-5xl">
            Açaí e sorvete que fazem o cliente voltar. E sobra mais no seu copo.
          </h1>
          <p className="mt-5 text-lg text-white/75">
            Responda 7 perguntas rápidas, em menos de 1 minuto. A gente entende a sua loja e te mostra o melhor jeito de comprar
            da StarTop.
          </p>
          <ul className="mt-6 space-y-3 text-white/85">
            <li className="flex gap-3">
              <span className="text-amarelo">✓</span> Linha StarTop completa: 10 sabores de açaí e 29 de sorvete, mais cremoso, mais saboroso.
            </li>
            <li className="flex gap-3">
              <span className="text-amarelo">✓</span> Frota própria: pediu hoje, chega em até 24 horas de Itaguaí a Angra dos Reis.
            </li>
            <li className="flex gap-3">
              <span className="text-amarelo">✓</span> Quer provar antes? A equipe leva a degustação até a sua loja.
            </li>
          </ul>
          <button onClick={comecar} className="mt-10 min-h-14 w-full rounded-2xl bg-amarelo px-6 text-lg font-bold text-black transition hover:brightness-110 active:scale-[.99] sm:w-auto">
            Quero comprar da distribuidora →
          </button>
          <p className="mt-4 text-xs text-white/50">
            Seus dados ficam só com a equipe da {configAtacado.marca}. <Link href="/atacado/privacidade" className="underline">Privacidade</Link>
          </p>
        </main>
      )}

      {etapa.tipo === "nome" && (
        <form
          className="flex flex-1 flex-col"
          onSubmit={(e) => {
            e.preventDefault();
            if (nome.trim().length >= 2) avancar();
          }}
        >
          <h2 className="text-2xl font-bold leading-snug sm:text-3xl">Pra começar, como posso te chamar?</h2>
          <input
            autoFocus
            value={nome}
            onChange={(e) => setNome(e.target.value)}
            autoComplete="given-name"
            placeholder="Seu nome"
            maxLength={80}
            className="mt-6 w-full border-b-2 border-white/20 bg-transparent py-3 text-2xl outline-none placeholder:text-white/30 focus:border-amarelo"
          />
          <BotaoContinuar desabilitado={nome.trim().length < 2} />
        </form>
      )}

      {etapa.tipo === "pergunta" &&
        (() => {
          const p = perguntas.find((x) => x.id === etapa.id)!;
          const valor = respostas[p.id];
          const marcado = (v: string) => (Array.isArray(valor) ? valor.includes(v) : valor === v);
          const primeira = perguntas[0]?.id === p.id;
          return (
            <section key={p.id} className="flex flex-1 flex-col">
              {p.imagem && (
                <div
                  className={`relative mb-5 overflow-hidden rounded-2xl shadow-lg shadow-black/30 ring-1 ring-white/10 ${
                    // foto quadrada: limita pela altura da tela para as opções caberem sem rolar (iPhone SE, notebook)
                    p.formato === "quadrada" ? "mx-auto w-full max-w-[min(100%,38svh)]" : ""
                  }`}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={p.imagem}
                    alt=""
                    className={
                      p.formato === "quadrada"
                        ? "aspect-square w-full object-cover"
                        : "aspect-[16/9] w-full object-cover sm:aspect-[2/1]"
                    }
                  />
                  <div className="absolute inset-x-0 bottom-0 flex items-end justify-between gap-2 bg-gradient-to-t from-[#24061f]/90 to-transparent px-2.5 pb-2 pt-10">
                    <Marca pequena={p.formato === "quadrada"} />
                    <span
                      className={`whitespace-nowrap rounded-full bg-amarelo py-1 font-bold uppercase tracking-wide text-black ${
                        p.formato === "quadrada" ? "px-2 text-[10px]" : "px-2.5 text-[11px]"
                      }`}
                    >
                      🚚 Entrega em 24h
                    </span>
                  </div>
                </div>
              )}
              {primeira && primeiroNome && <p className="mb-2 text-amarelo">Prazer, {primeiroNome}!</p>}
              <h2 className="text-2xl font-bold leading-snug sm:text-3xl">{p.titulo}</h2>
              {p.ajuda && <p className="mt-2 text-white/50">{p.ajuda}</p>}
              <div className="mt-6 space-y-3">
                {p.opcoes.map((o, i) => (
                  <button
                    key={o.valor}
                    type="button"
                    onClick={() => escolher(p.id, o.valor, p.multipla)}
                    aria-pressed={marcado(o.valor)}
                    className={`flex w-full items-center gap-3 rounded-2xl border px-4 py-4 text-left text-base transition ${
                      marcado(o.valor) ? "border-amarelo bg-amarelo/10 text-white" : "border-white/20 bg-white/[.05] text-white/85 hover:border-white/40"
                    }`}
                  >
                    <span
                      className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border text-xs font-bold ${
                        marcado(o.valor) ? "border-amarelo bg-amarelo text-black" : "border-white/25 text-white/50"
                      }`}
                    >
                      {marcado(o.valor) ? "✓" : String.fromCharCode(65 + i)}
                    </span>
                    {o.rotulo}
                  </button>
                ))}
              </div>
              {p.multipla && (
                <BotaoContinuar desabilitado={!Array.isArray(valor) || valor.length === 0} aoClicar={avancar} />
              )}
            </section>
          );
        })()}

      {etapa.tipo === "contato" && (
        <form className="flex flex-1 flex-col" onSubmit={enviar}>
          <h2 className="text-2xl font-bold leading-snug sm:text-3xl">Último passo{primeiroNome ? `, ${primeiroNome}` : ""}. Para qual WhatsApp a gente manda a sua condição?</h2>
          <label className="mt-6 block">
            <span className="text-sm text-white/60">WhatsApp com DDD</span>
            <input
              autoFocus
              required
              inputMode="tel"
              autoComplete="tel-national"
              value={contato.whatsapp}
              onChange={(e) => setContato((c) => ({ ...c, whatsapp: mascaraWhatsapp(e.target.value) }))}
              placeholder="(21) 99999-8888"
              className="mt-1 w-full border-b-2 border-white/20 bg-transparent py-3 text-xl outline-none placeholder:text-white/30 focus:border-amarelo"
            />
          </label>
          <label className="mt-5 block">
            <span className="text-sm text-white/60">Instagram da sua loja</span>
            <input
              value={contato.instagram}
              maxLength={120}
              autoComplete="organization"
              onChange={(e) => setContato((c) => ({ ...c, instagram: e.target.value }))}
              placeholder="Ex.: @acaidobairro"
              className="mt-1 w-full border-b-2 border-white/20 bg-transparent py-3 text-xl outline-none placeholder:text-white/30 focus:border-amarelo"
            />
          </label>
          <label className="mt-5 block">
            <span className="text-sm text-white/60">Bairro e cidade</span>
            <input
              value={contato.cidade}
              maxLength={80}
              autoComplete="address-level2"
              onChange={(e) => setContato((c) => ({ ...c, cidade: e.target.value }))}
              placeholder="Ex.: Centro, Itaguaí"
              className="mt-1 w-full border-b-2 border-white/20 bg-transparent py-3 text-xl outline-none placeholder:text-white/30 focus:border-amarelo"
            />
          </label>
          {/* campo isca: pessoas não veem, robôs preenchem */}
          <input
            tabIndex={-1}
            aria-hidden="true"
            autoComplete="off"
            name="site"
            value={contato.armadilha}
            onChange={(e) => setContato((c) => ({ ...c, armadilha: e.target.value }))}
            className="absolute -left-[9999px] h-0 w-0 opacity-0"
          />
          {erro && <p className="mt-5 rounded-xl bg-red-500/15 px-4 py-3 text-sm text-red-200 ring-1 ring-red-500/30">{erro}</p>}
          <button
            disabled={enviando || contato.whatsapp.replace(/\D/g, "").length < 10}
            className="mt-8 min-h-14 w-full rounded-2xl bg-amarelo px-6 text-lg font-bold text-black transition hover:brightness-110 disabled:opacity-40"
          >
            {enviando ? "Enviando…" : "Ver minha condição de atacado →"}
          </button>
          <p className="mt-3 text-xs text-white/40">
            Ao enviar, você aceita receber contato da {configAtacado.marca} pelo WhatsApp. <Link href="/atacado/privacidade" className="underline">Privacidade</Link>
          </p>
        </form>
      )}
    </div>
  );
}

function BotaoContinuar({ desabilitado, aoClicar }: { desabilitado: boolean; aoClicar?: () => void }) {
  return (
    <button
      type={aoClicar ? "button" : "submit"}
      onClick={aoClicar}
      disabled={desabilitado}
      className="mt-8 min-h-12 self-start rounded-xl bg-amarelo px-6 font-bold text-black transition hover:brightness-110 disabled:opacity-30"
    >
      Continuar →
    </button>
  );
}

function TelaResultado({ resultado, nome }: { resultado: Sucesso; nome: string }) {
  const zap = linkWhatsapp(resultado.whatsapp || configAtacado.whatsapp, resultado.mensagem);
  const [segundos, setSegundos] = useState(resultado.rota === "whatsapp" ? 5 : -1);

  // registra no painel que o lead foi para o WhatsApp (espera no máximo 1,2 s para não segurar a pessoa)
  const ir = useCallback(async () => {
    await Promise.race([registrarCliqueWhatsappAtacado(resultado.eventoId).catch(() => {}), new Promise((ok) => setTimeout(ok, 1200))]);
    window.location.href = zap;
  }, [resultado.eventoId, zap]);
  const irParaWhatsapp = (e: React.MouseEvent) => {
    e.preventDefault();
    setSegundos(-1);
    void ir();
  };

  // lead quente vai sozinho para o WhatsApp: quanto menos tempo entre o formulário e a conversa, mais fecha
  useEffect(() => {
    if (segundos < 0) return;
    if (segundos === 0) {
      void ir();
      return;
    }
    const t = setTimeout(() => setSegundos((s) => s - 1), 1000);
    return () => clearTimeout(t);
  }, [segundos, ir]);

  const botao = "flex min-h-14 w-full items-center justify-center rounded-2xl px-6 text-lg font-bold transition hover:brightness-110";
  const conteudo = {
    whatsapp: {
      titulo: `${nome ? `${nome}, sua` : "Sua"} loja tem o perfil que a distribuidora atende com prioridade.`,
      texto: "Sua mensagem já vai pronta com as suas respostas. É só enviar que um vendedor da StarTop te responde com a condição de atacado para o seu volume.",
    },
    contato: {
      titulo: `Recebemos${nome ? `, ${nome}` : ""}!`,
      texto: "Um vendedor da StarTop vai te chamar no WhatsApp em até 1 dia útil com a tabela e o próximo passo para a sua loja.",
    },
    catalogo: {
      titulo: `Obrigado${nome ? `, ${nome}` : ""}!`,
      texto: "Para você já conhecer os sabores e a cremosidade, separamos o catálogo. Quando a sua loja estiver pronta, é só chamar.",
    },
  }[resultado.rota];

  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-xl flex-col justify-center px-5 py-10">
      <div className="mb-6">
        <Marca grande />
      </div>
      <h1 className="text-3xl font-extrabold leading-tight sm:text-4xl">{conteudo.titulo}</h1>
      <p className="mt-4 text-lg text-white/70">{conteudo.texto}</p>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src="/atacado/linha-sorvetes.jpg"
        alt="Linha StarTop: sorvetes premium e tradicionais, creme de cupuaçu, creme americano e creme de tapioca com coco"
        className="mt-6 aspect-[4/3] w-full rounded-3xl object-cover object-[50%_45%] shadow-2xl shadow-black/40 ring-1 ring-white/10"
      />
      <div className="mt-8 space-y-3">
        {resultado.rota === "whatsapp" && (
          <>
            <a href={zap} onClick={irParaWhatsapp} className={`${botao} bg-[#25D366] text-black`}>
              Falar agora no WhatsApp
            </a>
            {segundos > 0 && <p className="text-center text-sm text-white/50">Abrindo o WhatsApp em {segundos}s…</p>}
          </>
        )}
        {resultado.rota === "contato" && (
          <a href={zap} onClick={irParaWhatsapp} className={`${botao} bg-amarelo text-black`}>
            Adiantar pelo WhatsApp
          </a>
        )}
        {resultado.rota === "catalogo" && (
          <>
            <a
              href={configAtacado.catalogo ?? zap}
              onClick={configAtacado.catalogo ? undefined : irParaWhatsapp}
              target={configAtacado.catalogo ? "_blank" : undefined}
              rel="noopener"
              className={`${botao} bg-amarelo text-black`}
            >
              {configAtacado.catalogo ? "Ver o catálogo" : "Pedir o catálogo no WhatsApp"}
            </a>
            <a href={configAtacado.instagram} target="_blank" rel="noopener" className={`${botao} border border-white/25 text-white`}>
              Ver a distribuidora no Instagram
            </a>
          </>
        )}
      </div>
    </div>
  );
}

function Marca({ grande, pequena }: { grande?: boolean; pequena?: boolean }) {
  // logo oficial recortado da arte da StarTop (fundo transparente)
  // eslint-disable-next-line @next/next/no-img-element
  return <img src="/atacado/logo-startop.png" alt="StarTop Açaí" className={grande ? "h-14 w-auto" : pequena ? "h-6 w-auto" : "h-8 w-auto"} />;
}
