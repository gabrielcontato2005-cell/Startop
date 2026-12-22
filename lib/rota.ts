import "server-only";

// Distância de carro da loja até o cliente, para a taxa e o pedido mínimo da entrega.
// Com GOOGLE_MAPS_API_KEY usa o Google Maps (Distance Matrix). Sem a chave, usa mapas
// gratuitos: OpenStreetMap (Nominatim) para achar o endereço e OSRM para a rota.

export type Endereco = { logradouro?: string; numero?: string; bairro?: string; cidade?: string; uf?: string; cep?: string };
type Ponto = { lat: number; lng: number };

const AGENTE = "StarTopPedidos/1.0 (catalogo de pedidos)";
const cacheKm = new Map<string, number | null>();
const cachePonto = new Map<string, Ponto | null>();

export function textoEndereco(e: Endereco) {
  const cep = (e.cep ?? "").replace(/\D/g, "");
  return [
    [e.logradouro, e.numero].filter(Boolean).join(", "),
    e.bairro,
    [e.cidade, e.uf].filter(Boolean).join(" - "),
    cep.length === 8 ? `${cep.slice(0, 5)}-${cep.slice(5)}` : "",
    "Brasil",
  ]
    .filter((x) => x && x.trim())
    .join(", ");
}

async function json(url: string, ms = 6000) {
  const r = await fetch(url, { headers: { "User-Agent": AGENTE, "Accept-Language": "pt-BR" }, signal: AbortSignal.timeout(ms), cache: "no-store" });
  if (!r.ok) throw new Error(`${new URL(url).host} ${r.status}`);
  return r.json();
}

async function buscarPonto(params: Record<string, string>): Promise<Ponto | null> {
  const r = (await json(`https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&countrycodes=br&${new URLSearchParams(params)}`)) as {
    lat: string;
    lon: string;
  }[];
  return r[0] ? { lat: Number(r[0].lat), lng: Number(r[0].lon) } : null;
}

/** Acha o ponto no mapa gratuito: rua com número; senão só a rua; senão o bairro; senão a cidade. */
async function pontoGratis(endereco: Endereco | string): Promise<Ponto | null> {
  const texto = typeof endereco === "string" ? endereco : textoEndereco(endereco);
  if (cachePonto.has(texto)) return cachePonto.get(texto)!;
  let p: Ponto | null = null;
  if (typeof endereco === "string") p = await buscarPonto({ q: endereco });
  else {
    const local = { city: endereco.cidade ?? "", state: endereco.uf ?? "" };
    const tentativas: Record<string, string>[] = [];
    if (endereco.logradouro && local.city) {
      if (endereco.numero) tentativas.push({ street: `${endereco.numero} ${endereco.logradouro}`, ...local });
      tentativas.push({ street: endereco.logradouro, ...local });
    }
    if (endereco.bairro) tentativas.push({ q: [endereco.bairro, endereco.cidade, endereco.uf].filter(Boolean).join(", ") });
    if (local.city) tentativas.push({ q: [endereco.cidade, endereco.uf].filter(Boolean).join(", ") });
    for (const t of tentativas) {
      p = await buscarPonto(t);
      if (p) break;
    }
  }
  cachePonto.set(texto, p);
  return p;
}

async function kmGratis(origem: Ponto, destino: Ponto): Promise<number | null> {
  const r = (await json(
    `https://router.project-osrm.org/route/v1/driving/${origem.lng},${origem.lat};${destino.lng},${destino.lat}?overview=false`,
  )) as { routes?: { distance: number }[] };
  const m = r.routes?.[0]?.distance;
  return m == null ? null : m / 1000;
}

async function kmGoogle(origem: string, destino: string, chave: string): Promise<number | null> {
  const r = (await json(
    `https://maps.googleapis.com/maps/api/distancematrix/json?units=metric&mode=driving&language=pt-BR&region=br&origins=${encodeURIComponent(origem)}&destinations=${encodeURIComponent(destino)}&key=${chave}`,
  )) as { status: string; rows?: { elements: { status: string; distance?: { value: number } }[] }[] };
  const el = r.rows?.[0]?.elements?.[0];
  return r.status === "OK" && el?.status === "OK" && el.distance ? el.distance.value / 1000 : null;
}

/**
 * Km de carro da loja (endereço das Configurações) até o cliente, com 1 casa decimal.
 * null quando não achou o endereço ou o serviço de mapa não respondeu: aí a equipe confere.
 */
export async function distanciaAteCliente(loja: { endereco: string; cep: string | null; lat: number | null; lng: number | null }, cliente: Endereco): Promise<number | null> {
  const destino = textoEndereco(cliente);
  // só a cidade já dá uma distância aproximada (o robô usa isso antes de saber a rua)
  if (!cliente.logradouro && !cliente.bairro && !cliente.cep && !cliente.cidade) return null;
  const chave = `${loja.endereco}|${destino}`;
  if (cacheKm.has(chave)) return cacheKm.get(chave)!;
  let km: number | null = null;
  try {
    const google = process.env.GOOGLE_MAPS_API_KEY;
    const origemTexto = [loja.endereco, loja.cep].filter(Boolean).join(", ");
    if (google) km = await kmGoogle(origemTexto, destino, google);
    if (km == null) {
      const origem = loja.lat != null && loja.lng != null ? { lat: Number(loja.lat), lng: Number(loja.lng) } : await pontoGratis(origemTexto);
      const fim = await pontoGratis(cliente);
      if (origem && fim) km = await kmGratis(origem, fim);
    }
  } catch (e) {
    console.error("rota", e);
    return null; // não guarda no cache: tenta de novo na próxima
  }
  const arredondado = km == null ? null : Math.round(km * 10) / 10;
  cacheKm.set(chave, arredondado);
  return arredondado;
}

/** Ponto no mapa de um endereço (para a rota do dia). Google Geocoding com a chave; senão OpenStreetMap. */
export async function localizarEndereco(e: Endereco): Promise<Ponto | null> {
  if (!e.logradouro && !e.bairro && !e.cep && !e.cidade) return null;
  try {
    const google = process.env.GOOGLE_MAPS_API_KEY;
    if (google) {
      const r = (await json(
        `https://maps.googleapis.com/maps/api/geocode/json?language=pt-BR&region=br&address=${encodeURIComponent(textoEndereco(e))}&key=${google}`,
      )) as { status: string; results?: { geometry: { location: Ponto } }[] };
      const p = r.results?.[0]?.geometry.location;
      if (r.status === "OK" && p) return { lat: p.lat, lng: p.lng };
    }
    return await pontoGratis(e);
  } catch (x) {
    console.error("localizar", x);
    return null;
  }
}

/**
 * Km e minutos de cada trecho pela rua, na ordem dada, e o desenho do caminho para o mapa (OSRM, gratuito).
 * null se o serviço não respondeu.
 */
export async function trechosPelaRua(pontos: Ponto[]): Promise<{ trechos: { km: number; minutos: number }[]; desenho: [number, number][] } | null> {
  if (pontos.length < 2) return { trechos: [], desenho: [] };
  try {
    const caminho = pontos.map((p) => `${p.lng},${p.lat}`).join(";");
    const r = (await json(`https://router.project-osrm.org/route/v1/driving/${caminho}?overview=full&geometries=geojson`, 8000)) as {
      routes?: { legs: { distance: number; duration: number }[]; geometry?: { coordinates: [number, number][] } }[];
    };
    const rota = r.routes?.[0];
    if (!rota) return null;
    return {
      trechos: rota.legs.map((l) => ({ km: l.distance / 1000, minutos: l.duration / 60 })),
      // o mapa usa [lat, lng]; o OSRM manda [lng, lat]
      desenho: (rota.geometry?.coordinates ?? []).map(([lng, lat]) => [lat, lng]),
    };
  } catch (x) {
    console.error("rota pela rua", x);
    return null;
  }
}
