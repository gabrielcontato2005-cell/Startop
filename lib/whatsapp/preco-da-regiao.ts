import "server-only";
import { consultarUm } from "@/lib/db";
import { lerConfig } from "@/lib/dados";
import { lojaDe } from "@/lib/pedido-catalogo";
import { regiaoDePreco, tabelaDaEntrega, type RegiaoDePreco } from "@/lib/regras/preco-regiao";
import { regiaoDoEndereco } from "@/lib/regras/regioes";
import { distanciaAteCliente } from "@/lib/rota";

/** "falta_endereco": é de Angra, mas só a cidade não diz se passa de 74 km (Angra tem bairro dos dois lados do limite). */
export type TabelaDoCliente = "normal" | RegiaoDePreco | "falta_endereco";

/** Qual tabela de preços vale para quem está conversando com o robô. O cadastro, conferido pela equipe, vale mais que a conversa. */
export async function tabelaDoCliente(whatsapp: string, dito: { cidade: string; bairro: string; cep: string }): Promise<TabelaDoCliente> {
  const cadastro = await consultarUm<{ cidade: string | null; bairro: string | null; distancia_km: number | null }>(
    `select cidade, bairro, distancia_km from clientes where whatsapp = $1 and not loja_propria and not consumidor_final limit 1`,
    [whatsapp],
  );
  const doCadastro = cadastro && regiaoDePreco(cadastro);
  if (doCadastro && (cadastro.distancia_km != null || doCadastro === "paracambi")) return tabelaDaEntrega(cadastro, cadastro.distancia_km) ?? "normal";
  const regiao = regiaoDePreco(dito);
  if (!regiao) return "normal";
  // Paraty e Paracambi não dependem da distância
  if (regiao === "paracambi" || regiaoDoEndereco(dito) === "paraty") return regiao;
  if (!dito.bairro.trim() && !dito.cep.trim()) return "falta_endereco";
  const km = await distanciaAteCliente(lojaDe(await lerConfig()), { ...dito, logradouro: "", numero: "", uf: "RJ" }).catch(() => null);
  if (km == null) return "falta_endereco";
  return tabelaDaEntrega(dito, km) ?? "normal";
}
