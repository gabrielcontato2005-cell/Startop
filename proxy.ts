import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

// Endereços da Ápice (ex.: apice-gestao.vercel.app ou um domínio próprio). Neles só existe o formulário:
// a raiz mostra /aplicar e qualquer outra tela do sistema de pedidos volta para a raiz.
// Lista em APICE_DOMINIOS (separada por vírgula); sem ela, vale qualquer endereço com "apice" no nome.
function ehDominioApice(host: string) {
  const h = host.toLowerCase().split(":")[0];
  const lista = (process.env.APICE_DOMINIOS ?? "").split(",").map((d) => d.trim().toLowerCase()).filter(Boolean);
  return lista.length ? lista.includes(h) : h.includes("apice");
}

// Renova a sessão do Supabase a cada navegação e manda para /entrar quem não está logado.
export async function proxy(request: NextRequest) {
  const caminho = request.nextUrl.pathname;
  if (ehDominioApice(request.headers.get("host") ?? "")) {
    if (caminho === "/") {
      const url = request.nextUrl.clone();
      url.pathname = "/aplicar";
      return NextResponse.rewrite(url);
    }
    if (caminho !== "/aplicar" && !caminho.startsWith("/aplicar/")) {
      const url = request.nextUrl.clone();
      url.pathname = "/";
      return NextResponse.redirect(url);
    }
  }
  // o formulário recebe tráfego de anúncio: não gasta tempo conferindo sessão
  if (caminho === "/aplicar" || caminho.startsWith("/aplicar/")) return NextResponse.next();
  if (caminho === "/atacado" || caminho.startsWith("/atacado/")) return NextResponse.next();
  if (caminho === "/pedir" || caminho.startsWith("/pedir/")) return NextResponse.next();
  // webhook da Meta e cron da Vercel: cada rota confere a própria assinatura/segredo
  if (caminho.startsWith("/api/whatsapp/")) return NextResponse.next();
  // fotos dos sabores e das caixas do catálogo: o cliente vê sem login
  if (caminho.startsWith("/catalogo/") && /\.(jpe?g|png|webp)$/.test(caminho)) return NextResponse.next();
  if (process.env.NODE_ENV !== "production" && process.env.AUTH_DEV_EMAIL) return NextResponse.next();

  let resposta = NextResponse.next({ request });
  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL ?? "",
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "",
    {
      cookies: {
        getAll: () => request.cookies.getAll(),
        setAll: (lista) => {
          lista.forEach(({ name, value }) => request.cookies.set(name, value));
          resposta = NextResponse.next({ request });
          lista.forEach(({ name, value, options }) => resposta.cookies.set(name, value, options));
        },
      },
    },
  );
  const { data } = await supabase.auth.getUser();
  if (!data.user && !request.nextUrl.pathname.startsWith("/entrar")) {
    const url = request.nextUrl.clone();
    url.pathname = "/entrar";
    url.search = "";
    return NextResponse.redirect(url);
  }
  return resposta;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|icon\\.png|apple-icon\\.png|icon-.*\\.png|icone-marca-.*\\.png|manifest.webmanifest|sw.js).*)"],
};
