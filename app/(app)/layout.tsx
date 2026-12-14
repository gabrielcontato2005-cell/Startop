import Casca from "@/components/casca";
import Navegacao from "@/components/navegacao";
import { exigirUsuario } from "@/lib/sessao";

export default async function LayoutApp({ children }: LayoutProps<"/">) {
  const usuario = await exigirUsuario();
  return (
    <>
      <main className="min-h-dvh">
        <Casca perfil={usuario.perfil}>{children}</Casca>
      </main>
      <Navegacao perfil={usuario.perfil} />
    </>
  );
}
