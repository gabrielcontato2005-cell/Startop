import { Aviso, Cartao, Pagina } from "@/components/ui";
import { formatarData, hojeSP } from "@/lib/regras/horario";
import { ROTA_DA_SEMANA, rotaDaSemanaAberta } from "@/lib/regras/rota-semanal";
import { formatarWhatsapp } from "@/lib/regras/telefone";
import { exigirDono } from "@/lib/sessao";
import { MODELO_NAO_EXISTE, statusDoModelo } from "@/lib/whatsapp/api";
import { contatosDaRota, type ContatoDaRota } from "@/lib/whatsapp/rota-da-semana";
import { dispararAvisoDaRota } from "./acoes";
import { BotaoEnviar } from "./botao";

export const metadata = { title: "Avisar da rota" };
export const maxDuration = 300;

const STATUS: Record<string, string> = {
  APPROVED: "aprovada",
  PENDING: "em análise na Meta",
  REJECTED: "recusada pela Meta",
  [MODELO_NAO_EXISTE]: "vai para análise da Meta no primeiro envio",
};

function Lista({ titulo, contatos }: { titulo: string; contatos: ContatoDaRota[] }) {
  if (!contatos.length) return null;
  return (
    <Cartao>
      <p className="mb-2 text-sm font-semibold">
        {titulo}: {contatos.length}
      </p>
      <ul className="space-y-1 text-sm">
        {contatos.map((c) => (
          <li key={c.id} className="flex justify-between gap-2">
            <span>
              {c.nome ?? "Sem nome"} <span className="opacity-60">{c.cidade ?? ""}</span>
            </span>
            <span className="whitespace-nowrap opacity-70">{formatarWhatsapp(c.whatsapp)}</span>
          </li>
        ))}
      </ul>
    </Cartao>
  );
}

export default async function AvisarDaRota({ searchParams }: PageProps<"/whatsapp/rota">) {
  await exigirDono();
  const sp = await searchParams;
  const [contatos, status] = await Promise.all([contatosDaRota(), statusDoModelo(ROTA_DA_SEMANA.modelo)]);
  const agora = contatos.filter((c) => !c.avisado && c.na_janela);
  const depois = contatos.filter((c) => !c.avisado && !c.na_janela);
  const aberta = rotaDaSemanaAberta(hojeSP());
  const aprovado = status === "APPROVED";

  return (
    <Pagina titulo={`🚚 Rota de ${ROTA_DA_SEMANA.lugar}`} voltar="/whatsapp">
      {sp.enviados !== undefined && (
        <Aviso tipo={Number(sp.erros) ? "alerta" : "ok"}>
          Enviados: {String(sp.enviados)}
          {Number(sp.aguardando) ? ` · esperando a Meta aprovar: ${String(sp.aguardando)}` : ""}
          {Number(sp.erros) ? ` · erros: ${String(sp.erros)}` : ""}
          {sp.parou ? " · parei porque os primeiros falharam" : ""}
          {sp.detalhe ? <span className="block text-xs">{String(sp.detalhe)}</span> : null}
        </Aviso>
      )}
      <Cartao className="space-y-3">
        <p className="whitespace-pre-wrap rounded-xl bg-emerald-500/10 p-3 text-sm ring-1 ring-emerald-400/30">{ROTA_DA_SEMANA.corpo.replace("{{1}}", "Maria")}</p>
        <p className="text-sm opacity-80">
          Vai uma vez só para cada pessoa. Quem já pediu, desistiu ou pediu para não receber fica de fora. Vale até {formatarData(ROTA_DA_SEMANA.ate)}.
        </p>
        {depois.length > 0 && (
          <p className="text-sm opacity-80">
            {aprovado
              ? "A Meta já aprovou a mensagem: todos recebem na hora."
              : `Quem escreveu nas últimas 24 horas recebe na hora. Os demais (${depois.length}) só depois que a Meta aprovar a mensagem (${STATUS[status] ?? status}). Quando aprovar, volte aqui e toque em enviar de novo.`}
          </p>
        )}
        {aberta ? (
          <form action={dispararAvisoDaRota}>
            <BotaoEnviar quantos={agora.length + (aprovado || status === MODELO_NAO_EXISTE ? depois.length : 0)} />
          </form>
        ) : (
          <Aviso tipo="info">O prazo desta rota já passou.</Aviso>
        )}
      </Cartao>
      <Lista titulo="Recebem agora" contatos={aprovado ? [...agora, ...depois] : agora} />
      {!aprovado && <Lista titulo="Recebem quando a Meta aprovar" contatos={depois} />}
      <Lista titulo="Já avisados" contatos={contatos.filter((c) => c.avisado)} />
    </Pagina>
  );
}
