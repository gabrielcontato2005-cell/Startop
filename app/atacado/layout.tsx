import type { Metadata, Viewport } from "next";
import Script from "next/script";
import { configAtacado } from "@/lib/leads-config";

export const metadata: Metadata = {
  title: { absolute: `${configAtacado.marca} · Atacado de açaí e sorvete na Costa Verde` },
  description: "Caixas de açaí e baldes de sorvete direto da distribuidora StarTop Costa Verde, com entrega de Itaguaí a Angra dos Reis. Responda em 1 minuto e receba sua condição de atacado.",
  robots: { index: true, follow: true },
  manifest: null,
  appleWebApp: false,
};

export const viewport: Viewport = { themeColor: "#2a0725", colorScheme: "dark" };

export default function LayoutAtacado({ children }: LayoutProps<"/atacado">) {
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
