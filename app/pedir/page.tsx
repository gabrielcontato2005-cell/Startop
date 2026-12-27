import TelaCatalogo from "./tela-catalogo";

export const dynamic = "force-dynamic";

export default async function Pedir({ searchParams }: PageProps<"/pedir">) {
  return <TelaCatalogo editar={(await searchParams).editar} />;
}
