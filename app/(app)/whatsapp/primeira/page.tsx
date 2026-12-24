import { Aviso, Botao, Cartao, Pagina } from "@/components/ui";
import { formatarWhatsapp } from "@/lib/regras/telefone";
import { exigirDono } from "@/lib/sessao";
import { statusDoModelo } from "@/lib/whatsapp/api";
import { leadsSemConversa } from "@/lib/whatsapp/followup";
import { lerConfigWhatsapp } from "@/lib/whatsapp/processar";
import { dispararPrimeira } from "./acoes";

export const metadata = { title: "1ª mensagem para leads" };
export const maxDuration = 300;

const ROTULO: Record<string, string> = { quente: "🔥 Quentes", morno: "🌤️ Mornos", frio: "❄️ Frios" };

export default async function PrimeiraMensagem({ searchParams }: PageProps<"/whatsapp/primeira">) {
  await exigirDono();
  const sp = await searchParams;
  const cfg = await lerConfigWhatsapp();
  const [leads, status] = await Promise.all([leadsSemConversa(), cfg.modelo_formulario ? statusDoModelo(cfg.modelo_formulario) : "sem modelo"]);
  const por = (t: string) => leads.filter((l) => (l.temperatura ?? "frio") === t);

  return (
    <Pagina titulo="👋 1ª mensagem para leads" voltar="/whatsapp">
      {sp.enviados !== undefined && (
        <Aviso tipo={Number(sp.erros) ? "alerta" : "ok"}>
          Enviados: {String(sp.enviados)} · erros: {String(sp.erros)}
          {sp.parou ? " · parei porque as primeiras falharam" : ""}
          {sp.detalhe ? <span className="block text-xs">{String(sp.detalhe)}</span> : null}
        </Aviso>
      )}
      {sp.erro === "confirmar" && <Aviso tipo="erro">Marque a confirmação e pelo menos uma temperatura.</Aviso>}
      <Cartao className="space-y-3">
        <p className="text-sm">
          Quem preencheu o formulário nos últimos 14 dias, nunca conversou no WhatsApp e não comprou. Recebe o modelo{" "}
          <b>{cfg.modelo_formulario || "—"}</b> (status na Meta: <b>{status}</b>) uma vez só. Quem já comprou, pediu para sair ou já está em conversa fica de fora.
        </p>
        <form action={dispararPrimeira} className="space-y-3">
          {["quente", "morno", "frio"].map((t) => (
            <label key={t} className="flex items-center gap-2 text-sm">
              <input type="checkbox" name="temperatura" value={t} defaultChecked={t === "quente"} /> {ROTULO[t]} ({por(t).length})
            </label>
          ))}
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" name="confirmo" value="sim" /> Confirmo o envio
          </label>
          <Botao disabled={!leads.length || status !== "APPROVED"}>Enviar agora</Botao>
        </form>
      </Cartao>
      {["quente", "morno", "frio"].map((t) => (
        <Cartao key={t}>
          <p className="mb-2 text-sm font-semibold">
            {ROTULO[t]}: {por(t).length}
          </p>
          <ul className="space-y-1 text-sm">
            {por(t).map((l) => (
              <li key={l.whatsapp} className="flex justify-between gap-2">
                <span>
                  {l.nome} <span className="opacity-60">{l.cidade ?? ""}</span>
                </span>
                <span className="opacity-70">{formatarWhatsapp(l.whatsapp)}</span>
              </li>
            ))}
          </ul>
        </Cartao>
      ))}
    </Pagina>
  );
}
