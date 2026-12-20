import Link from "next/link";
import { Abas, Cartao, Etiqueta, Pagina, Vazio } from "@/components/ui";
import { consultar } from "@/lib/db";
import { formatarData } from "@/lib/regras/horario";
import { formatarWhatsapp } from "@/lib/regras/telefone";
import { exigirEquipe } from "@/lib/sessao";
import { mudarDegustacao } from "../acoes";

export const metadata = { title: "Degustações" };

type Degustacao = {
  id: string;
  contato_id: string | null;
  nome: string | null;
  loja: string | null;
  whatsapp: string;
  endereco: string | null;
  cidade: string | null;
  data: string;
  periodo: string;
  observacoes: string | null;
  status: string;
};

const COR: Record<string, string> = {
  pedida: "bg-amarelo/15 text-amarelo",
  confirmada: "bg-sky-400/15 text-sky-200",
  feita: "bg-emerald-400/15 text-emerald-300",
  cancelada: "bg-red-500/15 text-red-300",
};

const FILTROS = [
  { valor: "proximas", rotulo: "Próximas" },
  { valor: "pedida", rotulo: "A confirmar" },
  { valor: "todas", rotulo: "Todas" },
];

export default async function Degustacoes({ searchParams }: PageProps<"/whatsapp/degustacoes">) {
  await exigirEquipe();
  const sp = await searchParams;
  const filtro = typeof sp.filtro === "string" && FILTROS.some((f) => f.valor === sp.filtro) ? sp.filtro : "proximas";
  const lista = await consultar<Degustacao>(
    `select id, contato_id, nome, loja, whatsapp, endereco, cidade, data, periodo, observacoes, status from degustacoes
      where case $1 when 'proximas' then data >= current_date and status in ('pedida', 'confirmada')
                    when 'pedida' then status = 'pedida' else true end
      order by data ${filtro === "todas" ? "desc" : "asc"}, periodo limit 200`,
    [filtro],
  );
  return (
    <Pagina titulo="Degustações" voltar="/whatsapp">
      <Abas itens={FILTROS.map((f) => ({ ...f, href: `/whatsapp/degustacoes?filtro=${f.valor}` }))} ativo={filtro} />
      {lista.length === 0 ? (
        <Vazio>Nenhuma degustação aqui. O vendedor do WhatsApp agenda quando o lojista quer provar.</Vazio>
      ) : (
        <div className="space-y-3">
          {lista.map((d) => (
            <Cartao key={d.id}>
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="font-semibold">
                    {formatarData(d.data)} · {d.periodo === "manha" ? "manhã" : "tarde"}
                  </div>
                  <div className="text-sm">
                    {d.contato_id ? (
                      <Link href={`/whatsapp/${d.contato_id}`} className="text-green-400">
                        {d.nome || formatarWhatsapp(d.whatsapp)}
                      </Link>
                    ) : (
                      d.nome || formatarWhatsapp(d.whatsapp)
                    )}
                    {d.loja && <span className="text-white/60"> · {d.loja}</span>}
                  </div>
                  <div className="text-sm text-white/60">{[d.endereco, d.cidade].filter(Boolean).join(" · ")}</div>
                  {d.observacoes && <div className="mt-1 text-sm text-white/70">📝 {d.observacoes}</div>}
                </div>
                <Etiqueta cor={COR[d.status]}>{d.status}</Etiqueta>
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                {d.status === "pedida" && (
                  <form action={mudarDegustacao} className="flex items-center gap-1">
                    <input type="hidden" name="id" value={d.id} />
                    <input type="hidden" name="status" value="confirmada" />
                    <input name="hora" placeholder="Horário (ex.: 10h)" className="min-h-9 w-36 rounded-xl border border-white/15 bg-white/[0.06] px-2 text-sm" />
                    <button className="rounded-xl bg-sky-500/20 px-3 py-1.5 text-sm font-semibold text-sky-100 ring-1 ring-sky-400/40">Confirmar e avisar</button>
                  </form>
                )}
                {d.status === "confirmada" && (
                  <form action={mudarDegustacao}>
                    <input type="hidden" name="id" value={d.id} />
                    <input type="hidden" name="status" value="feita" />
                    <button className="rounded-xl bg-emerald-500/15 px-3 py-1.5 text-sm font-semibold text-emerald-200 ring-1 ring-emerald-400/40">Marcar feita</button>
                  </form>
                )}
                {(d.status === "pedida" || d.status === "confirmada") && (
                  <form action={mudarDegustacao}>
                    <input type="hidden" name="id" value={d.id} />
                    <input type="hidden" name="status" value="cancelada" />
                    <button className="rounded-xl px-3 py-1.5 text-sm font-medium text-red-300 ring-1 ring-red-500/40">Cancelar</button>
                  </form>
                )}
              </div>
            </Cartao>
          ))}
        </div>
      )}
    </Pagina>
  );
}
