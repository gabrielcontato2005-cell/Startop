import { afterEach, describe, expect, it, vi } from "vitest";
import { distanciaAteCliente } from "@/lib/rota";

vi.mock("server-only", () => ({}));

// mapa de mentira: a mesma rua existe em Jacuecanga e no Frade, como acontece em Angra
const JACUECANGA = { lat: "-22.9974", lon: "-44.2390" };
const FRADE = { lat: "-22.9700", lon: "-44.4400" };
const CENTRO = { lat: "-23.0067", lon: "-44.3181" };
const JAPUIBA = { lat: "-22.9750", lon: "-44.3000" };
const CIDADE = { lat: "-22.9000", lon: "-44.2500" };
const ERRADO = { lat: "-22.9500", lon: "-44.0000" };

function mapa(ruas: { lat: string; lon: string }[]) {
  const destinos: string[] = [];
  vi.stubGlobal("fetch", async (url: string) => {
    const u = new URL(url);
    if (u.host.includes("osrm")) {
      destinos.push(u.pathname.split(";")[1]);
      return Response.json({ routes: [{ distance: 1000 }] });
    }
    const q = u.searchParams.get("q");
    if (u.searchParams.get("street")) return Response.json(ruas.slice(0, Number(u.searchParams.get("limit"))));
    return Response.json([q!.startsWith("Jacuecanga") ? JACUECANGA : q!.startsWith("Frade") ? FRADE : q!.startsWith("Centro") ? ERRADO : CIDADE]);
  });
  return destinos;
}
const loja = { endereco: "Loja", cep: null, lat: -22.86, lng: -43.77 };
const ir = (logradouro: string, bairro: string) => distanciaAteCliente(loja, { logradouro, numero: "10", bairro, cidade: "Angra dos Reis", uf: "RJ" });

describe("ponto do endereço no mapa gratuito", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("rua repetida na cidade: usa a que fica no bairro do cliente", async () => {
    const d = mapa([FRADE, JACUECANGA]);
    await ir("Rua A", "Jacuecanga");
    await ir("Rua A", "Frade");
    expect(d).toEqual([`${Number(JACUECANGA.lon)},${Number(JACUECANGA.lat)}`, `${Number(FRADE.lon)},${Number(FRADE.lat)}`]);
  });

  it("rua só em outro bairro: fica com o ponto do bairro", async () => {
    const d = mapa([FRADE, JAPUIBA]);
    await ir("Rua B", "Jacuecanga");
    expect(d).toEqual([`${Number(JACUECANGA.lon)},${Number(JACUECANGA.lat)}`]);
  });

  it("bairro Centro é o centro da cidade, não o meio do município", async () => {
    const d = mapa([]);
    await ir("Rua C", "Centro");
    expect(d).toEqual([`${Number(CENTRO.lon)},${Number(CENTRO.lat)}`]);
  });
});
