import TelaCatalogo from "../tela-catalogo";

// Aba de Angra dos Reis e Paraty: cadastro primeiro (CEP, quem recebe e telefone), depois o catálogo com o preço da região.
export const dynamic = "force-dynamic";

export default function PedirAngra() {
  return <TelaCatalogo abaRegiao="angra_paraty" />;
}
