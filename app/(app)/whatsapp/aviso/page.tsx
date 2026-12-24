import { Aviso, Botao, Campo, Cartao, Pagina } from "@/components/ui";
import { formatarWhatsapp } from "@/lib/regras/telefone";
import { exigirDono } from "@/lib/sessao";
import { clientesDoAviso, nomeDoAviso } from "@/lib/whatsapp/aviso";
import { enviarAviso } from "./acoes";

export const metadata = { title: "Aviso para clientes" };

export default async function AvisoClientes({ searchParams }: PageProps<"/whatsapp/aviso">) {
  await exigirDono();
  const sp = await searchParams;
  const modelo = String(sp.modelo ?? "aviso_numero_novo");
  const clientes = await clientesDoAviso(modelo);
  const faltam = clientes.filter((c) => !c.fora);

  return (
    <Pagina titulo="📣 Aviso para clientes" voltar="/whatsapp">
      {sp.enviados !== undefined && (
        <Aviso tipo={Number(sp.erros) ? "alerta" : "ok"}>
          Enviados: {String(sp.enviados)} · já tinham recebido: {String(sp.pulados)} · erros: {String(sp.erros)}
          {sp.detalhe ? <span className="block text-xs">{String(sp.detalhe)}</span> : null}
        </Aviso>
      )}
      {sp.erro === "confirmar" && <Aviso tipo="erro">Marque a confirmação antes de enviar.</Aviso>}
      <Cartao className="space-y-3">
        <p className="text-sm">
          Manda um modelo aprovado na Meta para quem tem pedido registrado no sistema (não cancelado), uma vez por número.
          Quem já recebeu este modelo fica de fora.
        </p>
        <form action={enviarAviso} className="space-y-3">
          <Campo rotulo="Nome do modelo aprovado" name="modelo" defaultValue={modelo} />
          <Campo rotulo="Idioma" name="idioma" defaultValue="pt_BR" />
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" name="confirmo" value="sim" /> Confirmo o envio para {faltam.length} cliente(s)
          </label>
          <Botao disabled={!faltam.length}>Enviar aviso</Botao>
        </form>
      </Cartao>
      <Cartao>
        <p className="mb-2 text-sm font-semibold">
          {clientes.length} cliente(s) · {faltam.length} a avisar
        </p>
        <ul className="space-y-1 text-sm">
          {clientes.map((c) => (
            <li key={c.whatsapp} className="flex justify-between gap-2">
              <span>
                {c.nome_loja} <span className="opacity-60">({nomeDoAviso(c)})</span>
              </span>
              <span className="opacity-70">
                {formatarWhatsapp(c.whatsapp)} {c.ja_avisado ? "✓" : c.fora ? `· fica de fora (${c.fora})` : ""}
              </span>
            </li>
          ))}
        </ul>
      </Cartao>
    </Pagina>
  );
}
