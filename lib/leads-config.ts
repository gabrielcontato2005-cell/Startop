// Configuração do formulário de leads da Ápice. Tudo vem de variáveis de ambiente (Vercel), para trocar
// número, links e pixel sem mexer no código. As NEXT_PUBLIC_ aparecem no navegador; as outras só no servidor.

const limpar = (v: string | undefined) => (v && v.trim() !== "" ? v.trim() : null);

export const configLeads = {
  marca: limpar(process.env.NEXT_PUBLIC_APICE_MARCA) ?? "Ápice",
  /** WhatsApp comercial só com dígitos e DDI. Padrão: número provisório que o gabriel passou em 2026-12-06. */
  whatsapp: limpar(process.env.NEXT_PUBLIC_APICE_WHATSAPP)?.replace(/\D/g, "") ?? "5521971947302",
  instagram: limpar(process.env.NEXT_PUBLIC_APICE_INSTAGRAM) ?? "https://www.instagram.com/gestao.apicee/",
  /** Link de agenda (Calendly, Google Agenda...) para o lead morno marcar horário. Opcional. */
  agenda: limpar(process.env.NEXT_PUBLIC_APICE_AGENDA_URL),
  /** Material gratuito para o lead frio (PDF, aula, destaque do Instagram). Opcional. */
  conteudo: limpar(process.env.NEXT_PUBLIC_APICE_CONTEUDO_URL),
  /** Produto ou curso para quem quer aprender a ser gestor. Opcional. */
  produto: limpar(process.env.NEXT_PUBLIC_APICE_PRODUTO_URL),
  pixelId: limpar(process.env.NEXT_PUBLIC_META_PIXEL_ID),
};

// Formulário de leads do atacado StarTop (/atacado): compradores de caixas de açaí e sorvete.
export const configAtacado = {
  marca: "StarTop Açaí",
  /** WhatsApp da venda de caixas, chip novo do robô (o 21 96651-3432 foi cancelado em 22/12/2026). */
  whatsapp: limpar(process.env.NEXT_PUBLIC_STARTOP_WHATSAPP)?.replace(/\D/g, "") ?? "5521990850677",
  /** Instagram da distribuidora StarTop Costa Verde (a do gabriel); @startopfabioofc é da fábrica, outro dono. */
  instagram: limpar(process.env.NEXT_PUBLIC_STARTOP_INSTAGRAM) ?? "https://www.instagram.com/distribuidora_startopcostav/",
  /** Catálogo em PDF ou link (opcional). Sem ele, o lead frio vai para o WhatsApp pedir a tabela. */
  catalogo: limpar(process.env.NEXT_PUBLIC_STARTOP_CATALOGO_URL),
  /** Pixel da distribuidora: conjunto de dados "Star Top Açaí Costav" (portfólio _itaguai), ligado à conta de anúncios 01.
   *  O ID do pixel é público (aparece no navegador); a variável da Vercel só serve para trocar sem mexer no código. */
  pixelId: limpar(process.env.NEXT_PUBLIC_STARTOP_PIXEL_ID) ?? "27460441456891203",
};
