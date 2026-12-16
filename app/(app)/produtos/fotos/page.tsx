import { Pagina, Secao } from "@/components/ui";
import { consultar } from "@/lib/db";
import { exigirDono } from "@/lib/sessao";
import { SUPABASE_URL } from "@/lib/supabase";
import Midias, { type SaborMidia } from "./midias";

export const metadata = { title: "Fotos e vídeos do catálogo" };

export default async function Fotos() {
  await exigirDono();
  const sabores = await consultar<SaborMidia & { linha: string }>(
    `select s.id, s.nome, l.nome as linha, l.categoria, s.foto_url, s.video_url
       from sabores s join linhas l on l.id = s.linha_id
      where s.ativo and l.ativo and exists (select 1 from produtos p where p.sabor_id = s.id and p.ativo)
      order by l.ordem, s.nome`,
  );
  const linhas = new Map<string, SaborMidia[]>();
  for (const s of sabores) linhas.set(s.linha, [...(linhas.get(s.linha) ?? []), s]);
  const comFoto = sabores.filter((s) => s.foto_url).length;

  return (
    <Pagina titulo="Fotos e vídeos" voltar="/produtos">
      <p className="mb-4 text-sm text-white/65">
        A foto e o vídeo aparecem no catálogo dos clientes, em cada sabor. Use foto real e nítida do produto (de preferência quadrada). Vídeo
        curto, até 50 MB. {comFoto} de {sabores.length} sabores com foto.
      </p>
      {[...linhas].map(([linha, lista]) => (
        <Secao key={linha} titulo={linha}>
          <Midias sabores={lista} supabaseUrl={SUPABASE_URL} chave={process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? ""} />
        </Secao>
      ))}
    </Pagina>
  );
}
