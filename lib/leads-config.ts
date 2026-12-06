// Configuração do formulário de leads da Ápice. Tudo vem de variáveis de ambiente (Vercel), para trocar
// número, links e pixel sem mexer no código. As NEXT_PUBLIC_ aparecem no navegador; as outras só no servidor.

const limpar = (v: string | undefined) => (v && v.trim() !== "" ? v.trim() : null);

export const configLeads = {
  marca: limpar(process.env.NEXT_PUBLIC_APICE_MARCA) ?? "Ápice",
  /** WhatsApp comercial só com dígitos e DDI, ex.: 5521999998888. Sem ele, o botão abre o WhatsApp sem destino. */
  whatsapp: limpar(process.env.NEXT_PUBLIC_APICE_WHATSAPP)?.replace(/\D/g, "") ?? null,
  instagram: limpar(process.env.NEXT_PUBLIC_APICE_INSTAGRAM) ?? "https://www.instagram.com/gestao.apicee/",
  /** Link de agenda (Calendly, Google Agenda...) para o lead morno marcar horário. Opcional. */
  agenda: limpar(process.env.NEXT_PUBLIC_APICE_AGENDA_URL),
  /** Material gratuito para o lead frio (PDF, aula, destaque do Instagram). Opcional. */
  conteudo: limpar(process.env.NEXT_PUBLIC_APICE_CONTEUDO_URL),
  /** Produto ou curso para quem quer aprender a ser gestor. Opcional. */
  produto: limpar(process.env.NEXT_PUBLIC_APICE_PRODUTO_URL),
  pixelId: limpar(process.env.NEXT_PUBLIC_META_PIXEL_ID),
};
