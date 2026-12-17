import "server-only";
import webpush from "web-push";
import { consultar, consultarUm } from "./db";

type Chaves = { publica: string; privada: string };

let chaves: Chaves | null | undefined;

/** Chaves VAPID: da Vercel (VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY) ou, sem elas, da tabela push_chaves. */
export async function chavesPush(): Promise<Chaves | null> {
  if (chaves !== undefined) return chaves;
  if (process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY) {
    chaves = { publica: process.env.VAPID_PUBLIC_KEY, privada: process.env.VAPID_PRIVATE_KEY };
  } else {
    chaves = await consultarUm<Chaves>(`select publica, privada from push_chaves limit 1`).catch(() => null);
  }
  return chaves;
}

/**
 * Manda notificação para o celular de quem é dono ou atendente e ligou o aviso de pedidos.
 * Nunca derruba o pedido: qualquer erro aqui só vai para o log.
 */
export async function avisarEquipe(titulo: string, corpo: string, url: string, tag = "pedido-catalogo") {
  try {
    const k = await chavesPush();
    if (!k) return;
    const inscricoes = await consultar<{ id: string; endpoint: string; p256dh: string; auth: string }>(
      `select i.id, i.endpoint, i.p256dh, i.auth from push_inscricoes i join usuarios u on u.id = i.usuario_id
        where u.ativo and u.perfil in ('dono', 'atendente')`,
    );
    const dados = JSON.stringify({ titulo, corpo, url, tag });
    await Promise.all(
      inscricoes.map(async (i) => {
        try {
          await webpush.sendNotification({ endpoint: i.endpoint, keys: { p256dh: i.p256dh, auth: i.auth } }, dados, {
            vapidDetails: { subject: "https://startop-nu.vercel.app", publicKey: k.publica, privateKey: k.privada },
            TTL: 3600,
            urgency: "high",
          });
        } catch (e) {
          const status = (e as { statusCode?: number }).statusCode;
          // aparelho desinstalou ou tirou a permissão: apaga a inscrição
          if (status === 404 || status === 410) await consultar(`delete from push_inscricoes where id = $1`, [i.id]);
          else console.error("push", status, e);
        }
      }),
    );
  } catch (e) {
    console.error("push", e);
  }
}
