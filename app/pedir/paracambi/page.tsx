import { redirect } from "next/navigation";

// Paracambi teve tabela própria por algumas horas e voltou ao preço normal (28/12/2026). O link pode já estar com clientes.
export default async function PedirParacambi({ searchParams }: PageProps<"/pedir/paracambi">) {
  const busca = new URLSearchParams(Object.entries(await searchParams).flatMap(([k, v]) => [v ?? []].flat().map((x) => [k, x])));
  redirect(busca.size ? `/pedir?${busca}` : "/pedir");
}
