"use client";

import { createClient } from "@supabase/supabase-js";
import { useState } from "react";
import { prepararEnvio, salvarMidia } from "./acoes";

export type SaborMidia = { id: string; nome: string; categoria: string; foto_url: string | null; video_url: string | null };

/** Diminui a foto para no máximo 1200 px (JPG): o catálogo abre rápido mesmo no 4G. */
async function reduzirFoto(arquivo: File): Promise<Blob> {
  const img = await createImageBitmap(arquivo);
  const escala = Math.min(1, 1200 / Math.max(img.width, img.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(img.width * escala);
  canvas.height = Math.round(img.height * escala);
  canvas.getContext("2d")!.drawImage(img, 0, 0, canvas.width, canvas.height);
  return new Promise((ok, erro) => canvas.toBlob((b) => (b ? ok(b) : erro(new Error("foto"))), "image/jpeg", 0.85));
}

export default function Midias({ sabores, supabaseUrl, chave }: { sabores: SaborMidia[]; supabaseUrl: string; chave: string }) {
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
      {sabores.map((s) => (
        <Item key={s.id} sabor={s} supabaseUrl={supabaseUrl} chave={chave} />
      ))}
    </div>
  );
}

function Item({ sabor, supabaseUrl, chave }: { sabor: SaborMidia; supabaseUrl: string; chave: string }) {
  const [foto, setFoto] = useState(sabor.foto_url);
  const [video, setVideo] = useState(sabor.video_url);
  const [enviando, setEnviando] = useState<"" | "foto" | "video">("");
  const [erro, setErro] = useState("");

  async function enviar(tipo: "foto" | "video", arquivo: File | undefined) {
    if (!arquivo) return;
    setErro("");
    if (tipo === "video" && arquivo.size > 50 * 1024 * 1024) return setErro("Vídeo passa de 50 MB.");
    setEnviando(tipo);
    try {
      const corpo: Blob = tipo === "foto" ? await reduzirFoto(arquivo) : arquivo;
      const mime = tipo === "foto" ? "image/jpeg" : arquivo.type || "video/mp4";
      const p = await prepararEnvio(sabor.id, tipo, mime);
      if (!p.ok) return setErro(p.erro);
      const { error } = await createClient(supabaseUrl, chave).storage.from("catalogo").uploadToSignedUrl(p.caminho, p.token, corpo, { contentType: mime });
      if (error) return setErro("Falhou o envio. Tente de novo.");
      const r = await salvarMidia(sabor.id, tipo, p.url);
      if (r.erro) return setErro(r.erro);
      if (tipo === "foto") setFoto(p.url);
      else setVideo(p.url);
    } catch {
      setErro("Não consegui ler o arquivo.");
    } finally {
      setEnviando("");
    }
  }

  async function tirar(tipo: "foto" | "video") {
    await salvarMidia(sabor.id, tipo, null);
    if (tipo === "foto") setFoto(null);
    else setVideo(null);
  }

  return (
    <div className="overflow-hidden rounded-2xl bg-white/[0.04] ring-1 ring-white/10">
      <div className="relative aspect-square bg-black/30">
        {foto ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={foto} alt={sabor.nome} className="h-full w-full object-cover" />
        ) : (
          <div className="flex h-full items-center justify-center text-4xl text-white/20">{sabor.categoria === "sorvete" ? "🍨" : sabor.categoria === "acai" ? "🫐" : "📦"}</div>
        )}
        {video && <span className="absolute right-2 top-2 rounded-full bg-black/70 px-2 py-0.5 text-xs font-bold">▶ vídeo</span>}
        {enviando && <div className="absolute inset-0 flex items-center justify-center bg-black/60 text-sm font-bold">Enviando {enviando}…</div>}
      </div>
      <div className="p-2.5">
        <div className="mb-2 truncate text-sm font-semibold">{sabor.nome}</div>
        <div className="grid grid-cols-2 gap-1.5 text-xs font-semibold">
          <label className="flex min-h-9 cursor-pointer items-center justify-center rounded-lg bg-amarelo/15 text-amarelo ring-1 ring-amarelo/30">
            {foto ? "Trocar foto" : "+ Foto"}
            <input type="file" accept="image/*" className="hidden" disabled={!!enviando} onChange={(e) => enviar("foto", e.target.files?.[0])} />
          </label>
          <label className="flex min-h-9 cursor-pointer items-center justify-center rounded-lg bg-white/5 text-violet-200 ring-1 ring-violet-400/30">
            {video ? "Trocar vídeo" : "+ Vídeo"}
            <input type="file" accept="video/*" className="hidden" disabled={!!enviando} onChange={(e) => enviar("video", e.target.files?.[0])} />
          </label>
        </div>
        {(foto || video) && (
          <div className="mt-1.5 flex justify-between text-[11px] text-white/40">
            {foto ? <button onClick={() => tirar("foto")}>tirar foto</button> : <span />}
            {video && <button onClick={() => tirar("video")}>tirar vídeo</button>}
          </div>
        )}
        {erro && <p className="mt-1.5 text-xs text-red-300">{erro}</p>}
      </div>
    </div>
  );
}
