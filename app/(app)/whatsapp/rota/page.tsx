import { Abas, Aviso, Cartao, Pagina, Vazio } from "@/components/ui";
import { hojeSP } from "@/lib/regras/horario";
import { ROTAS_AVISADAS, rotasAbertas } from "@/lib/regras/rota-semanal";
import { formatarWhatsapp } from "@/lib/regras/telefone";
import { exigirDono } from "@/lib/sessao";
import { MODELO_NAO_EXISTE, statusDoModelo } from "@/lib/whatsapp/api";
import { contatosDaRota, type ContatoDaRota } from "@/lib/whatsapp/rota-da-semana";
import { dispararAvisoDaRota, pedirAprovacaoDaRota } from "./acoes";
import { BotaoEnviar } from "./botao";

export const metadata = { title: "Avisar da rota" };
export const maxDuration = 300;

const STATUS: Record<string, string> = {
  APPROVED: "aprovada",
  PENDING: "em análise na Meta",
  REJECTED: "recusada pela Meta",
  [MODELO_NAO_EXISTE]: "ainda não foi para a análise da Meta",
};

function Pessoa({ c }: { c: ContatoDaRota }) {
  return (
    <span className="flex min-w-0 flex-1 justify-between gap-2">
      <span className="min-w-0">
        {c.nome ?? c.loja ?? "Sem nome"} <span className="opacity-60">{[c.nome && c.loja, c.cidade].filter(Boolean).join(" · ")}</span>
        {c.comprou && <span className="ml-1 whitespace-nowrap text-xs text-emerald-300">já comprou</span>}
      </span>
      <span className="whitespace-nowrap opacity-70">{formatarWhatsapp(c.whatsapp)}</span>
    </span>
  );
}

function Escolha({ titulo, contatos, marcado }: { titulo: string; contatos: ContatoDaRota[]; marcado: (c: ContatoDaRota) => boolean }) {
  if (!contatos.length) return null;
  return (
    <fieldset>
      <legend className="mb-1 text-sm font-semibold">
        {titulo}: {contatos.length}
      </legend>
      {contatos.map((c) => (
        <label key={c.id} className="flex min-h-11 items-center gap-3 text-sm">
          <input type="checkbox" name="contato" value={c.id} defaultChecked={marcado(c)} className="h-5 w-5 shrink-0" />
          <Pessoa c={c} />
        </label>
      ))}
    </fieldset>
  );
}

export default async function AvisarDaRota({ searchParams }: PageProps<"/whatsapp/rota">) {
  await exigirDono();
  const sp = await searchParams;
  const abertas = rotasAbertas(hojeSP());
  const id = abertas.find((r) => r === sp.rota) ?? abertas[0];
  if (!id)
    return (
      <Pagina titulo="🚚 Avisar da rota" voltar="/whatsapp">
        <Vazio>Nenhuma rota sendo montada agora.</Vazio>
      </Pagina>
    );
  const rota = ROTAS_AVISADAS[id];
  const [contatos, status] = await Promise.all([contatosDaRota(id), statusDoModelo(rota.modelo)]);
  const aprovado = status === "APPROVED";
  const faltam = contatos.filter((c) => !c.avisado);
  const agora = faltam.filter((c) => aprovado || c.na_janela);
  const depois = faltam.filter((c) => !aprovado && !c.na_janela);
  const marcado = (c: ContatoDaRota) => !c.comprou && rota.marcado(c);
  const avisados = contatos.filter((c) => c.avisado);

  return (
    <Pagina titulo={`🚚 Rota de ${rota.lugar}`} voltar="/whatsapp">
      {abertas.length > 1 && <Abas ativo={id} itens={abertas.map((r) => ({ valor: r, rotulo: ROTAS_AVISADAS[r].lugar, href: `/whatsapp/rota?rota=${r}` }))} />}
      {sp.enviados !== undefined && (
        <Aviso tipo={Number(sp.erros) ? "alerta" : "ok"}>
          Enviados: {String(sp.enviados)}
          {Number(sp.aguardando) ? ` · esperando a Meta aprovar: ${String(sp.aguardando)}` : ""}
          {Number(sp.erros) ? ` · erros: ${String(sp.erros)}` : ""}
          {sp.parou ? " · parei porque os primeiros falharam" : ""}
          {sp.detalhe ? <span className="block text-xs">{String(sp.detalhe)}</span> : null}
        </Aviso>
      )}
      {sp.pedido && <Aviso tipo="ok">Mensagem enviada para a análise da Meta. Nenhum cliente recebeu nada.</Aviso>}
      {sp.falha && <Aviso tipo="erro">{String(sp.falha)}</Aviso>}
      <Cartao className="space-y-3">
        <p className="whitespace-pre-wrap rounded-xl bg-emerald-500/10 p-3 text-sm ring-1 ring-emerald-400/30">{rota.corpo.replace("{{1}}", "Maria")}</p>
        <p className="text-sm opacity-80">Vai uma vez só para cada pessoa. Quem está com pedido aberto, desistiu ou pediu para não receber fica de fora. Quem já comprou vem
          desmarcado: marque se ainda não chamou essa pessoa.</p>
        {depois.length > 0 && (
          <div className="space-y-2">
            <p className="text-sm opacity-80">
              Quem escreveu nas últimas 24 horas recebe na hora. Os outros só depois que a Meta aprovar a mensagem ({STATUS[status] ?? status}). Quando aprovar, volte aqui e
              envie de novo.
            </p>
            {status === MODELO_NAO_EXISTE && (
              <form action={pedirAprovacaoDaRota}>
                <input type="hidden" name="rota" value={id} />
                <BotaoEnviar texto="Pedir aprovação da Meta" enviando="Pedindo..." estilo="secundario" />
              </form>
            )}
          </div>
        )}
      </Cartao>
      {faltam.length > 0 && (
        <Cartao>
          <form key={`${id}-${faltam.length}-${status}`} action={dispararAvisoDaRota} className="space-y-4">
            <input type="hidden" name="rota" value={id} />
            <Escolha titulo="Recebem agora" contatos={agora} marcado={marcado} />
            <Escolha titulo="Recebem quando a Meta aprovar" contatos={depois} marcado={marcado} />
            <BotaoEnviar texto="Enviar para os marcados" enviando="Enviando..." />
          </form>
        </Cartao>
      )}
      {avisados.length > 0 && (
        <Cartao>
          <p className="mb-2 text-sm font-semibold">Já avisados: {avisados.length}</p>
          <ul className="space-y-1 text-sm">
            {avisados.map((c) => (
              <li key={c.id} className="flex">
                <Pessoa c={c} />
              </li>
            ))}
          </ul>
        </Cartao>
      )}
    </Pagina>
  );
}
