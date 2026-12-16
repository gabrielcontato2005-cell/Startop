-- Fotos do leite em pó Leitino e das colheres, enviadas pelo gabriel em 2026-12-16.
update public.sabores s set foto_url = coalesce(s.foto_url, '/catalogo/sabores/leite-em-po-leitino.jpg')
  from public.linhas l where l.id = s.linha_id and l.nome = 'Leite em pó';
update public.sabores s set foto_url = coalesce(s.foto_url, '/catalogo/sabores/colheres.jpg')
  from public.linhas l where l.id = s.linha_id and l.nome = 'Colheres';
