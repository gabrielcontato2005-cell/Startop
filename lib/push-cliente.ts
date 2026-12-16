"use client";

import { chavePublicaPush, salvarInscricaoPush } from "./avisos";

export type ResultadoPush = "ok" | "negado" | "instalar" | "sem-suporte" | "erro";

export const ehIphone = () =>
  /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

export const instalado = () =>
  window.matchMedia("(display-mode: standalone)").matches || (navigator as unknown as { standalone?: boolean }).standalone === true;

const temPush = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

function chaveBinaria(base64: string) {
  const pad = "=".repeat((4 - (base64.length % 4)) % 4);
  const bruto = atob((base64 + pad).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(bruto, (c) => c.charCodeAt(0));
}

/**
 * Liga o apito de pedido novo neste aparelho (notificação push, funciona com o celular bloqueado).
 * No iPhone só existe depois de instalar o sistema na tela inicial.
 */
export async function ativarPush(pedirPermissao = true): Promise<ResultadoPush> {
  if (!temPush()) return ehIphone() && !instalado() ? "instalar" : "sem-suporte";
  try {
    let permissao = Notification.permission;
    if (permissao === "default" && pedirPermissao) permissao = await Notification.requestPermission();
    if (permissao !== "granted") return "negado";
    const reg = await navigator.serviceWorker.register("/sw.js");
    await navigator.serviceWorker.ready;
    const chave = await chavePublicaPush();
    if (!chave) return "sem-suporte";
    const inscricao =
      (await reg.pushManager.getSubscription()) ??
      (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: chaveBinaria(chave) }));
    const ok = await salvarInscricaoPush(inscricao.toJSON(), navigator.userAgent);
    return ok ? "ok" : "erro";
  } catch (e) {
    console.error(e);
    return "erro";
  }
}
