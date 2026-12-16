-- Mais sabores com foto e vídeo (reels do @distribuidora_startopcostav). Só preenche quem ainda não tem.
update public.sabores s set
  foto_url = coalesce(s.foto_url, v.foto),
  video_url = coalesce(s.video_url, v.video)
from (values
  ('Sorvete premium', 'Pistache', '/catalogo/sabores/pistache.jpg', 'https://www.instagram.com/reel/DgaCZQDym1m/'),
  ('Sorvete premium', 'Romeu e Julieta', '/catalogo/sabores/romeu-e-julieta.jpg', 'https://www.instagram.com/reel/Df-dtA7Sr19/'),
  ('Sorvete premium', 'Abacaxi com Vinho', '/catalogo/sabores/abacaxi-com-vinho.jpg', 'https://www.instagram.com/reel/Dfib3N1S3je/'),
  ('Sorvete premium', 'Mousse de Maracujá', '/catalogo/sabores/mousse-de-maracuja.jpg', 'https://www.instagram.com/reel/DfBvXCPkcLy/'),
  ('Sorvete tradicional', 'Torta Alemã', '/catalogo/sabores/torta-alema.jpg', 'https://www.instagram.com/reel/DffgiVUTOJR/'),
  ('Sorvete tradicional', 'Morango com Pedaços', '/catalogo/sabores/morango-com-pedacos.jpg', 'https://www.instagram.com/reel/Df97X3zSOMD/')
) as v(linha, sabor, foto, video), public.linhas l
where l.id = s.linha_id and l.nome = v.linha and s.nome = v.sabor;
