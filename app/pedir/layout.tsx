import type { Metadata, Viewport } from "next";
import Script from "next/script";
import { configAtacado } from "@/lib/leads-config";

export const metadata: Metadata = {
  title: { absolute: `${configAtacado.marca} · Catálogo e pedidos` },
  description: "Escolha os sabores de açaí e sorvete, faça seu pedido e acompanhe a entrega.",
  robots: { index: false, follow: false },
  // o cliente pode pôr o catálogo na tela inicial do celular, como um app (ícone "StarTop Pedir")
  manifest: "/pedir/manifest.webmanifest",
  appleWebApp: { capable: true, title: "StarTop Pedir", statusBarStyle: "black-translucent" },
};

export const viewport: Viewport = { themeColor: "#2a0725", colorScheme: "dark" };

export default function LayoutPedir({ children }: LayoutProps<"/pedir">) {
  const pixel = configAtacado.pixelId;
  return (
    <div className="min-h-dvh bg-[radial-gradient(120%_80%_at_50%_0%,#5a1650_0%,#3d0b36_45%,#24061f_100%)] text-white selection:bg-amarelo selection:text-black">
      {children}
      {pixel && (
        <Script id="meta-pixel" strategy="afterInteractive">
          {`!function(f,b,e,v,n,t,s){if(f.fbq)return;n=f.fbq=function(){n.callMethod?n.callMethod.apply(n,arguments):n.queue.push(arguments)};if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version='2.0';n.queue=[];t=b.createElement(e);t.async=!0;t.src=v;s=b.getElementsByTagName(e)[0];s.parentNode.insertBefore(t,s)}(window,document,'script','https://connect.facebook.net/en_US/fbevents.js');fbq('init',${JSON.stringify(pixel)});fbq('track','PageView');`}
        </Script>
      )}
    </div>
  );
}
