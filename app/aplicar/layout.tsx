import type { Metadata, Viewport } from "next";
import Script from "next/script";
import { configLeads } from "@/lib/leads-config";

export const metadata: Metadata = {
  title: { absolute: `${configLeads.marca} · Gestão de delivery, marketing e vídeo` },
  description: "Responda em menos de 1 minuto e descubra como levar sua loja ao topo do iFood, 99Food e Keeta.",
  robots: { index: true, follow: true },
  manifest: null,
  appleWebApp: false,
  icons: null,
};

export const viewport: Viewport = { themeColor: "#050505", colorScheme: "dark" };

export default function LayoutAplicar({ children }: LayoutProps<"/aplicar">) {
  const pixel = configLeads.pixelId;
  return (
    <div className="min-h-dvh bg-[#050505] text-white selection:bg-amarelo selection:text-black">
      {children}
      {pixel && (
        <Script id="meta-pixel" strategy="afterInteractive">
          {`!function(f,b,e,v,n,t,s){if(f.fbq)return;n=f.fbq=function(){n.callMethod?n.callMethod.apply(n,arguments):n.queue.push(arguments)};if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version='2.0';n.queue=[];t=b.createElement(e);t.async=!0;t.src=v;s=b.getElementsByTagName(e)[0];s.parentNode.insertBefore(t,s)}(window,document,'script','https://connect.facebook.net/en_US/fbevents.js');fbq('init',${JSON.stringify(pixel)});fbq('track','PageView');`}
        </Script>
      )}
    </div>
  );
}
