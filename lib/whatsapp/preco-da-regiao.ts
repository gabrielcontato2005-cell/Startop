import "server-only";
import { consultarUm } from "@/lib/db";
import { lerConfig } from "@/lib/dados";
import { lojaDe } from "@/lib/pedido-catalogo";
import { ehAngraOuParaty, pagaPrecoDaRegiao } from "@/lib/regras/preco-regiao";
import { regiaoDoEndereco } from "@/lib/regras/regioes";
import { distanciaAteCliente } from "@/lib/rota";

/** "falta_endereco": é de Angra, mas só a cidade não diz se passa de 74 km (Angra tem bairro dos dois lados do limite). */
export type TabelaDoCliente = "normal" | "regiao" | "falta_endereco";

/** Qual tabela de preços vale para quem está conversando com o robô. O cadastro, conferido pela equipe, vale mais que a conversa. */
export async function tabelaDoCliente(whatsapp: string, dito: { cidade: string; bairro: string; cep: string }): Promise<TabelaDoCliente> {
  const cadastro = await consultarUm<{ cidade: string | null; bairro: string | null; distancia_km: number | null }>(
    `select cidade, bairro, distancia_km from clientes where whatsapp = $1 and not loja_propria and not consumidor_final limit 1`,
    [whatsapp],
  );
  if (cadastro?.distancia_km != null && ehAngraOuParaty(cadastro)) return pagaPrecoDaRegiao(cadastro, cadastro.distancia_km) ? "regiao" : "normal";
  if (!ehAngraOuParaty(dito)) return "normal";
  if (regiaoDoEndereco(dito) === "paraty") return "regiao";
  if (!dito.bairro.trim() && !dito.cep.trim()) return "falta_endereco";
  const km = await distanciaAteCliente(lojaDe(await lerConfig()), { ...dito, logradouro: "", numero: "", uf: "RJ" }).catch(() => null);
  if (km == null) return "falta_endereco";
  return pagaPrecoDaRegiao(dito, km) ? "regiao" : "normal";
}
