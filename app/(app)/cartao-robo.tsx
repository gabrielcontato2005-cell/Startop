import Link from "next/link";
import { consultarUm } from "@/lib/db";
import { contarEsperando, lerConfigWhatsapp } from "@/lib/whatsapp/processar";

/** Atalho do robô no Início: situação, conversas que precisam da equipe e, para o dono, saldo e ajustes. */
export default async function CartaoRobo({ dono = false }: { dono?: boolean }) {
  const dados = await Promise.all([
    lerConfigWhatsapp(),
    contarEsperando(),
    consultarUm<{ n: number }>(
      `select count(*)::int as n from whatsapp_contatos where (not robo_ativo or robo_pausado_ate > now() or nao_lidas > 0) and etapa <> 'nao_incomodar'`,
    ),
  ]).catch(() => null);
  if (!dados) return null;
  const [cfg, esperando, atencao] = dados;
  const resta = Math.max(0, cfg.ia_saldo_usd - cfg.ia_gasto_usd);
  const situacao = !cfg.robo_ligado
    ? { texto: "Desligado", cor: "bg-red-500/20 text-red-200" }
    : esperando > 0
      ? { texto: `${esperando} sem resposta`, cor: "bg-orange-500/20 text-orange-200" }
      : { texto: "Ligado", cor: "bg-emerald-500/20 text-emerald-200" };
  const botao = "flex min-h-12 items-center justify-center rounded-xl px-2 text-center text-sm font-bold ring-1";
  return (
    <section className="mb-5 rounded-2xl bg-white/[0.04] p-4 ring-1 ring-white/10">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <h2 className="font-extrabold">🤖 Robô do WhatsApp</h2>
        <span className={`rounded-full px-2 py-0.5 text-xs font-bold ${situacao.cor}`}>{situacao.texto}</span>
        {dono && cfg.ia_saldo_usd > 0 && (
          <span className={`ml-auto text-xs ${resta <= 1 ? "font-bold text-red-300" : "text-white/55"}`}>Saldo da IA: cerca de US$ {resta.toFixed(2)}</span>
        )}
      </div>
      <div className={`grid gap-2 ${dono ? "grid-cols-3" : "grid-cols-2"}`}>
        <Link href="/whatsapp" className={`${botao} bg-emerald-500/15 text-emerald-100 ring-emerald-400/30`}>
          Conversas
        </Link>
        <Link href="/whatsapp?filtro=atencao" className={`${botao} bg-amarelo/10 text-amber-100 ring-amarelo/30`}>
          Precisa de você{atencao?.n ? ` (${atencao.n})` : ""}
        </Link>
        {dono && (
          <Link href="/whatsapp/config" className={`${botao} bg-white/5 text-white/85 ring-white/15`}>
            Saldo e ajustes
          </Link>
        )}
      </div>
    </section>
  );
}
