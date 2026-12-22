import Link from "next/link";
import { Cartao, Etiqueta, Pagina, Vazio } from "@/components/ui";
import { consultar } from "@/lib/db";
import { formatarDataHora } from "@/lib/regras/horario";
import { formatarWhatsapp } from "@/lib/regras/telefone";
import { exigirEquipe } from "@/lib/sessao";

export const metadata = { title: "Elogios e reclamações" };

type Feedback = {
  id: string;
  criado_em: string;
  tipo: "elogio" | "reclamacao";
  resumo: string;
  pode_publicar: boolean;
  resolvido_em: string | null;
  contato_id: string | null;
  nome: string | null;
  whatsapp: string | null;
};

export default async function Feedbacks() {
  await exigirEquipe();
  const itens = await consultar<Feedback>(
    `select f.id, f.criado_em, f.tipo, f.resumo, f.pode_publicar, f.resolvido_em, f.contato_id, coalesce(w.nome, w.nome_perfil, w.loja) as nome, w.whatsapp
       from whatsapp_feedbacks f left join whatsapp_contatos w on w.id = f.contato_id
      order by (f.tipo = 'reclamacao' and f.resolvido_em is null) desc, f.criado_em desc limit 200`,
  );
  return (
    <Pagina titulo="💬 Elogios e reclamações" voltar="/whatsapp">
      {!itens.length && <Vazio>Nenhum elogio ou reclamação ainda. O robô registra aqui o que os clientes mandarem no WhatsApp.</Vazio>}
      <div className="space-y-2">
        {itens.map((f) => (
          <Cartao key={f.id} className="text-sm">
            <div className="flex flex-wrap items-center gap-2">
              {f.tipo === "elogio" ? (
                <Etiqueta cor="bg-emerald-500/15 text-emerald-200">💜 Elogio{f.pode_publicar ? " · pode postar" : ""}</Etiqueta>
              ) : (
                <Etiqueta cor={f.resolvido_em ? "bg-white/10 text-white/60" : "bg-red-500/15 text-red-200"}>
                  ⚠️ Reclamação{f.resolvido_em ? " · resolvida" : " · em aberto"}
                </Etiqueta>
              )}
              {f.contato_id ? (
                <Link href={`/whatsapp/${f.contato_id}`} className="font-medium text-violet-200">
                  {f.nome || (f.whatsapp ? formatarWhatsapp(f.whatsapp) : "cliente")}
                </Link>
              ) : null}
              <span className="text-white/40">{formatarDataHora(f.criado_em)}</span>
            </div>
            <div className="mt-1 whitespace-pre-line text-white/80">{f.resumo}</div>
          </Cartao>
        ))}
      </div>
    </Pagina>
  );
}
