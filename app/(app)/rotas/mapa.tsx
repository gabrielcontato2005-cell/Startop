"use client";

import "leaflet/dist/leaflet.css";
import { useEffect, useRef } from "react";

export type ParadaMapa = { lat: number; lng: number; numero: number; titulo: string; tipo: "entrega" | "degustacao"; feita: boolean; proxima: boolean };

/**
 * Mapa da rota do dia, no estilo de app de entregador: a loja, as paradas numeradas na ordem
 * e o caminho pela rua. Mapa do OpenStreetMap (grátis, sem chave).
 */
export function MapaRota({ origem, paradas, desenho }: { origem: { lat: number; lng: number }; paradas: ParadaMapa[]; desenho: [number, number][] }) {
  const caixa = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let mapa: import("leaflet").Map | null = null;
    let observador: ResizeObserver | null = null;
    let cancelado = false;
    (async () => {
      const L = (await import("leaflet")).default;
      if (cancelado || !caixa.current) return;
      mapa = L.map(caixa.current, { zoomControl: true, attributionControl: true });
      L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
        maxZoom: 19,
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
      }).addTo(mapa);

      const icone = (html: string, tamanho = 34) => L.divIcon({ html, className: "", iconSize: [tamanho, tamanho], iconAnchor: [tamanho / 2, tamanho / 2] });
      const pontos: [number, number][] = [[origem.lat, origem.lng]];
      L.marker([origem.lat, origem.lng], {
        icon: icone(
          `<div style="width:38px;height:38px;border-radius:12px;background:#3d0b36;border:3px solid #facc15;display:flex;align-items:center;justify-content:center;font-size:18px;box-shadow:0 2px 8px #0008">🏠</div>`,
          38,
        ),
        zIndexOffset: 1000,
      })
        .addTo(mapa)
        .bindPopup("<b>StarTop</b><br>saída e volta");

      if (desenho.length > 1) {
        L.polyline(desenho, { color: "#7c3aed", weight: 6, opacity: 0.85 }).addTo(mapa);
      } else if (paradas.length) {
        L.polyline([[origem.lat, origem.lng], ...paradas.filter((p) => !p.feita).map((p) => [p.lat, p.lng] as [number, number])], {
          color: "#7c3aed",
          weight: 4,
          dashArray: "8 8",
        }).addTo(mapa);
      }

      for (const p of paradas) {
        const cor = p.feita ? "#6b7280" : p.tipo === "degustacao" ? "#ec4899" : p.proxima ? "#16a34a" : "#facc15";
        const texto = p.feita ? "✓" : String(p.numero);
        const tamanho = p.proxima ? 40 : 32;
        L.marker([p.lat, p.lng], {
          icon: icone(
            `<div style="width:${tamanho}px;height:${tamanho}px;border-radius:50%;background:${cor};color:${p.feita || p.tipo === "degustacao" || p.proxima ? "#fff" : "#3d0b36"};border:3px solid #fff;display:flex;align-items:center;justify-content:center;font:800 ${p.proxima ? 17 : 14}px system-ui;box-shadow:0 2px 8px #0008">${texto}</div>`,
            tamanho,
          ),
          zIndexOffset: p.proxima ? 900 : p.feita ? 0 : 500,
        })
          .addTo(mapa)
          .bindPopup(`<b>${p.numero}. ${p.titulo.replace(/</g, "&lt;")}</b>`)
          .on("click", () => document.getElementById(`parada-${p.numero}`)?.scrollIntoView({ behavior: "smooth", block: "center" }));
        pontos.push([p.lat, p.lng]);
      }
      const enquadrar = () => {
        if (!mapa) return;
        mapa.invalidateSize();
        // sem animação: o Leaflet ignora um novo enquadramento enquanto anima o zoom, e o mapa ficava longe demais
        if (pontos.length > 1) mapa.fitBounds(L.latLngBounds(pontos), { padding: [36, 36], animate: false });
        else mapa.setView(pontos[0], 13);
      };
      enquadrar();
      // o tamanho da caixa só fica certo depois do CSS e do layout: enquadra de novo quando ele mudar
      observador = new ResizeObserver(() => enquadrar());
      observador.observe(caixa.current);
    })();
    return () => {
      cancelado = true;
      observador?.disconnect();
      mapa?.remove();
    };
  }, [origem, paradas, desenho]);

  return <div ref={caixa} className="h-[55vh] min-h-72 w-full overflow-hidden rounded-2xl ring-1 ring-white/10 lg:h-[480px]" />;
}
