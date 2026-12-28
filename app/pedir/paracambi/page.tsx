import TelaCatalogo from "../tela-catalogo";

// Aba de Paracambi e região: cadastro primeiro (CEP, quem recebe e telefone), depois o catálogo com o preço da região.
export const dynamic = "force-dynamic";

export default function PedirParacambi() {
  return <TelaCatalogo abaRegiao="paracambi" />;
}
