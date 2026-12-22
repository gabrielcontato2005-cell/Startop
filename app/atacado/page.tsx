import FormularioAtacado from "./formulario-atacado";

// o envio espera uns minutos (after) para o robô chamar quem não escreveu no WhatsApp
export const maxDuration = 300;

// Formulário público de leads do atacado StarTop (anúncios e link na bio). Não exige login: ver proxy.ts.
export default function Atacado() {
  return <FormularioAtacado />;
}
