-- Fotos e reels reais de cada sabor (Instagram @distribuidora_startopcostav, dez/2026). As fotos são quadros dos
-- reels, guardadas em public/catalogo/sabores; o vídeo abre o reel do Instagram dentro do catálogo.
-- Só preenche sabor que ainda não tem foto/vídeo: não apaga o que o dono subir pela tela de Fotos.
update public.sabores s set foto_url = coalesce(s.foto_url, '/catalogo/sabores/brownie.jpg'), video_url = coalesce(s.video_url, 'https://www.instagram.com/reel/Dg-8bESSN7F/')
  from public.linhas l where l.id = s.linha_id and l.nome = 'Sorvete premium' and s.nome = 'Brownie';
update public.sabores s set foto_url = coalesce(s.foto_url, '/catalogo/sabores/bombom-de-morango.jpg'), video_url = coalesce(s.video_url, 'https://www.instagram.com/reel/Dg-TQmSS65R/')
  from public.linhas l where l.id = s.linha_id and l.nome = 'Sorvete tradicional' and s.nome = 'Bombom de Morango';
update public.sabores s set foto_url = coalesce(s.foto_url, '/catalogo/sabores/banana-com-nutella.jpg'), video_url = coalesce(s.video_url, 'https://www.instagram.com/reel/Dg-NZsWR_Jp/')
  from public.linhas l where l.id = s.linha_id and l.nome = 'Sorvete premium' and s.nome = 'Banana com Nutella';
update public.sabores s set foto_url = coalesce(s.foto_url, '/catalogo/sabores/prestigio.jpg'), video_url = coalesce(s.video_url, 'https://www.instagram.com/reel/Dg8XsPKSRDR/')
  from public.linhas l where l.id = s.linha_id and l.nome = 'Sorvete premium' and s.nome = 'Prestígio';
update public.sabores s set foto_url = coalesce(s.foto_url, '/catalogo/sabores/milho-verde.jpg'), video_url = coalesce(s.video_url, 'https://www.instagram.com/reel/Dg7uaaHS-1J/')
  from public.linhas l where l.id = s.linha_id and l.nome = 'Sorvete tradicional' and s.nome = 'Milho Verde';
update public.sabores s set foto_url = coalesce(s.foto_url, '/catalogo/sabores/oreo.jpg'), video_url = coalesce(s.video_url, 'https://www.instagram.com/reel/Dg5y2BVSkt3/')
  from public.linhas l where l.id = s.linha_id and l.nome = 'Sorvete premium' and s.nome = 'Oreo';
update public.sabores s set foto_url = coalesce(s.foto_url, '/catalogo/sabores/blue-ice.jpg'), video_url = coalesce(s.video_url, 'https://www.instagram.com/reel/Dg5JrPAyAJL/')
  from public.linhas l where l.id = s.linha_id and l.nome = 'Sorvete tradicional' and s.nome = 'Blue Ice';
update public.sabores s set foto_url = coalesce(s.foto_url, '/catalogo/sabores/ferrero-rocher.jpg'), video_url = coalesce(s.video_url, 'https://www.instagram.com/reel/Dg3OG_nyhAq/')
  from public.linhas l where l.id = s.linha_id and l.nome = 'Sorvete premium' and s.nome = 'Ferrero Rocher';
update public.sabores s set foto_url = coalesce(s.foto_url, '/catalogo/sabores/flocos.jpg'), video_url = coalesce(s.video_url, 'https://www.instagram.com/reel/Dg2k5B-Sohx/')
  from public.linhas l where l.id = s.linha_id and l.nome = 'Sorvete tradicional' and s.nome = 'Flocos';
update public.sabores s set foto_url = coalesce(s.foto_url, '/catalogo/sabores/ninho-trufado.jpg'), video_url = coalesce(s.video_url, 'https://www.instagram.com/reel/Dg0pTlbSWeJ/')
  from public.linhas l where l.id = s.linha_id and l.nome = 'Sorvete premium' and s.nome = 'Ninho Trufado';
update public.sabores s set foto_url = coalesce(s.foto_url, '/catalogo/sabores/chocolate.jpg'), video_url = coalesce(s.video_url, 'https://www.instagram.com/reel/Dg0AD5EyHuO/')
  from public.linhas l where l.id = s.linha_id and l.nome = 'Sorvete tradicional' and s.nome = 'Chocolate';
update public.sabores s set foto_url = coalesce(s.foto_url, '/catalogo/sabores/kinder-ovo.jpg'), video_url = coalesce(s.video_url, 'https://www.instagram.com/reel/DgyEfEPyixd/')
  from public.linhas l where l.id = s.linha_id and l.nome = 'Sorvete premium' and s.nome = 'Kinder Ovo';
update public.sabores s set foto_url = coalesce(s.foto_url, '/catalogo/sabores/acai-banana.jpg'), video_url = coalesce(s.video_url, 'https://www.instagram.com/reel/DgxbREsS7Q-/')
  from public.linhas l where l.id = s.linha_id and l.nome = 'Açaí tradicional' and s.nome = 'Banana';
update public.sabores s set foto_url = coalesce(s.foto_url, '/catalogo/sabores/acai-natural.jpg'), video_url = coalesce(s.video_url, 'https://www.instagram.com/reel/DgvfqbMywRb/')
  from public.linhas l where l.id = s.linha_id and l.nome = 'Açaí tradicional' and s.nome = 'Natural';
update public.sabores s set foto_url = coalesce(s.foto_url, '/catalogo/sabores/acai-com-ninho.jpg'), video_url = coalesce(s.video_url, 'https://www.instagram.com/reel/Dgu2cMmyWyQ/')
  from public.linhas l where l.id = s.linha_id and l.nome = 'Açaí mesclado' and s.nome = 'Ninho';
