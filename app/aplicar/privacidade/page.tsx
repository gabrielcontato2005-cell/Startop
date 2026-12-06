import Link from "next/link";
import { configLeads } from "@/lib/leads-config";

export const metadata = { title: { absolute: `Privacidade · ${configLeads.marca}` } };

export default function Privacidade() {
  const m = configLeads.marca;
  return (
    <div className="mx-auto max-w-xl space-y-4 px-5 py-10 text-white/80">
      <Link href="/aplicar" className="text-amarelo">‹ Voltar</Link>
      <h1 className="text-2xl font-bold text-white">Privacidade</h1>
      <p>
        As respostas deste formulário, seu nome, WhatsApp, loja e cidade são usados só pela equipe da {m} para entender o seu
        negócio e entrar em contato com você. Não vendemos nem repassamos seus dados.
      </p>
      <p>
        Também guardamos de qual link ou anúncio você veio, para saber quais campanhas funcionam. Se você chegou por um anúncio da
        Meta (Instagram ou Facebook), a Meta recebe a informação de que houve um cadastro, com telefone e nome criptografados, para
        medir o resultado do anúncio.
      </p>
      <p>
        Pela LGPD, você pode pedir a qualquer momento para ver, corrigir ou apagar seus dados: é só mandar uma mensagem para a {m}
        {configLeads.whatsapp ? " pelo WhatsApp" : " pelo Instagram"}.
      </p>
    </div>
  );
}
