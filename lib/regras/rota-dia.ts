// Rota do dia: em que ordem passar nas entregas e degustações, quantos km, que horas chega em cada uma
// e os links do Google Maps para o entregador. Regras puras, sem rede.

export type Ponto = { lat: number; lng: number };

/** Km em linha reta entre dois pontos (fórmula de haversine). */
export function kmReta(a: Ponto, b: Ponto): number {
  const r = 6371;
  const rad = (g: number) => (g * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * r * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Na estrada da Costa Verde a rua anda uns 35% a mais que a linha reta: estimativa quando o mapa não responde. */
export const FATOR_ESTRADA = 1.35;

function custoTotal(origem: Ponto, ordem: Ponto[], voltar: boolean) {
  let km = 0;
  let atual = origem;
  for (const p of ordem) {
    km += kmReta(atual, p);
    atual = p;
  }
  if (voltar && ordem.length) km += kmReta(atual, origem);
  return km;
}

/**
 * Ordem das paradas que faz o caminho mais curto (aproximado): começa pela mais perto e vai para a
 * mais perto dali; depois melhora trocando trechos (2-opt). Devolve os índices na ordem de visita.
 * `fixasNoInicio` são índices que precisam ir primeiro, na ordem dada (ex.: pedido com hora marcada cedo).
 */
export function ordenarParadas(origem: Ponto, paradas: Ponto[], voltar = true, fixasNoInicio: number[] = []): number[] {
  const restantes = new Set(paradas.map((_, i) => i));
  const ordem: number[] = [];
  let atual = origem;
  for (const i of fixasNoInicio) {
    if (!restantes.has(i)) continue;
    ordem.push(i);
    restantes.delete(i);
    atual = paradas[i];
  }
  const inicioLivre = ordem.length;
  while (restantes.size) {
    let melhor = -1;
    let melhorKm = Infinity;
    for (const i of restantes) {
      const km = kmReta(atual, paradas[i]);
      if (km < melhorKm) {
        melhorKm = km;
        melhor = i;
      }
    }
    ordem.push(melhor);
    restantes.delete(melhor);
    atual = paradas[melhor];
  }
  // 2-opt: inverte trechos enquanto encurtar o caminho
  const pts = () => ordem.map((i) => paradas[i]);
  let melhorou = true;
  let voltas = 0;
  while (melhorou && voltas++ < 50) {
    melhorou = false;
    for (let a = inicioLivre; a < ordem.length - 1; a++) {
      for (let b = a + 1; b < ordem.length; b++) {
        const antes = custoTotal(origem, pts(), voltar);
        const trecho = ordem.slice(a, b + 1).reverse();
        const nova = [...ordem.slice(0, a), ...trecho, ...ordem.slice(b + 1)];
        if (custoTotal(origem, nova.map((i) => paradas[i]), voltar) + 1e-9 < antes) {
          ordem.splice(0, ordem.length, ...nova);
          melhorou = true;
        }
      }
    }
  }
  return ordem;
}

export type Trecho = { km: number; minutos: number };

/** Estimativa de cada trecho quando não há rota pela rua: linha reta × fator, a 45 km/h de média. */
export function trechosEstimados(origem: Ponto, ordem: Ponto[], voltar: boolean): Trecho[] {
  const t: Trecho[] = [];
  let atual = origem;
  for (const p of [...ordem, ...(voltar && ordem.length ? [origem] : [])]) {
    const km = kmReta(atual, p) * FATOR_ESTRADA;
    t.push({ km, minutos: (km / 45) * 60 });
    atual = p;
  }
  return t;
}

/** Hora prevista de chegada em cada parada ("HH:MM"), saindo às `saida` e ficando `minutosEmCada[i]` minutos na parada i.
 * `naoAntes[i]` é a hora combinada: quem chega antes espera, e as próximas paradas contam a espera. */
export function horariosDeChegada(saida: string, trechos: Trecho[], minutosEmCada: number[], naoAntes: (string | null)[] = []): string[] {
  const [h, m] = saida.split(":").map(Number);
  let min = (h || 0) * 60 + (m || 0);
  const r: string[] = [];
  for (let i = 0; i < minutosEmCada.length; i++) {
    min += trechos[i]?.minutos ?? 0;
    const [hc, mc] = (naoAntes[i] ?? "00:00").split(":").map(Number);
    min = Math.max(min, hc * 60 + mc);
    const arred = Math.round(min);
    r.push(`${String(Math.floor(arred / 60) % 24).padStart(2, "0")}:${String(arred % 60).padStart(2, "0")}`);
    min += minutosEmCada[i];
  }
  return r;
}

const coord = (p: Ponto) => `${p.lat.toFixed(6)},${p.lng.toFixed(6)}`;

/**
 * Links do Google Maps com a rota já na ordem. O link aceita até 9 paradas no meio do caminho:
 * rota maior vira mais de um link, cada um começando onde o anterior terminou.
 */
export function linksGoogleMaps(origem: Ponto, ordem: Ponto[], voltar: boolean): string[] {
  if (!ordem.length) return [];
  const todos = [...ordem, ...(voltar ? [origem] : [])];
  const links: string[] = [];
  let inicio = origem;
  for (let i = 0; i < todos.length; i += 10) {
    const bloco = todos.slice(i, i + 10);
    const destino = bloco[bloco.length - 1];
    const meio = bloco.slice(0, -1);
    const q = new URLSearchParams({ api: "1", origin: coord(inicio), destination: coord(destino), travelmode: "driving" });
    if (meio.length) q.set("waypoints", meio.map(coord).join("|"));
    links.push(`https://www.google.com/maps/dir/?${q.toString()}`);
    inicio = destino;
  }
  return links;
}

/** Link para abrir só uma parada no app de mapas do celular (Google Maps ou Waze). */
export function linkNavegar(p: Ponto, app: "google" | "waze" = "google"): string {
  return app === "waze"
    ? `https://waze.com/ul?ll=${coord(p)}&navigate=yes`
    : `https://www.google.com/maps/dir/?api=1&destination=${coord(p)}&travelmode=driving`;
}
