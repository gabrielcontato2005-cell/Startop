import { describe, expect, it } from "vitest";
import { horariosDeChegada, kmReta, linkNavegar, linksGoogleMaps, ordenarParadas, trechosEstimados } from "@/lib/regras/rota-dia";

const loja = { lat: -22.86, lng: -43.78 }; // Itaguaí
const muriqui = { lat: -22.92, lng: -43.95 };
const mangaratiba = { lat: -22.96, lng: -44.04 };
const angra = { lat: -23.0, lng: -44.32 };
const coroa = { lat: -22.89, lng: -43.86 };

describe("rota do dia", () => {
  it("distância em linha reta plausível (Itaguaí → Angra ~ 58 km)", () => {
    const d = kmReta(loja, angra);
    expect(d).toBeGreaterThan(50);
    expect(d).toBeLessThan(65);
  });

  it("ordena pela costa, sem ir e voltar", () => {
    const paradas = [angra, coroa, mangaratiba, muriqui];
    const ordem = ordenarParadas(loja, paradas, false);
    expect(ordem.map((i) => paradas[i])).toEqual([coroa, muriqui, mangaratiba, angra]);
  });

  it("respeita paradas com hora marcada no começo", () => {
    const paradas = [coroa, angra, muriqui];
    const ordem = ordenarParadas(loja, paradas, true, [1]);
    expect(ordem[0]).toBe(1);
    expect(new Set(ordem)).toEqual(new Set([0, 1, 2]));
  });

  it("estima trechos e soma a volta para a loja", () => {
    const t = trechosEstimados(loja, [coroa, muriqui], true);
    expect(t).toHaveLength(3);
    expect(t.every((x) => x.km > 0 && x.minutos > 0)).toBe(true);
  });

  it("hora de chegada soma o tempo de cada parada", () => {
    const trechos = [{ km: 10, minutos: 20 }, { km: 5, minutos: 10 }, { km: 5, minutos: 15 }];
    expect(horariosDeChegada("08:00", trechos, [10, 30, 10])).toEqual(["08:20", "08:40", "09:25"]);
    expect(horariosDeChegada("23:50", [{ km: 1, minutos: 20 }], [0])).toEqual(["00:10"]);
  });

  it("quem chega antes da hora combinada espera, e a espera empurra as próximas", () => {
    const trechos = [{ km: 10, minutos: 20 }, { km: 5, minutos: 10 }];
    expect(horariosDeChegada("08:00", trechos, [30, 10], ["14:00", null])).toEqual(["14:00", "14:40"]);
    expect(horariosDeChegada("08:00", trechos, [30, 10], ["08:10", null])).toEqual(["08:20", "09:00"]);
  });

  it("divide o link do Google Maps a cada 10 paradas", () => {
    const muitas = Array.from({ length: 23 }, (_, i) => ({ lat: -22.9 - i / 100, lng: -43.8 - i / 100 }));
    const links = linksGoogleMaps(loja, muitas, true);
    expect(links.length).toBeGreaterThan(1);
    expect(links[0]).toContain("google.com/maps/dir");
    expect(linkNavegar(angra, "waze")).toContain("waze.com");
  });
});
