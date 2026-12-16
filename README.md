# StarTop Pedidos

Sistema de pedidos, estoque e clientes da StarTop CostaV (Itaguaí, RJ). Funciona no navegador do celular
e pode ser instalado na tela inicial (PWA).

O que tem nesta primeira fase:

- **Pedidos**: pedido em poucos toques, "repetir último pedido", sabores de sempre do cliente, desconto
  automático (R$ 2 por caixa a partir de 10 caixas de açaí 10 L), acréscimo de 10% no cartão, pedido mínimo
  de 1 caixa a cada 5 km, taxa de entrega sugerida e editável, resumo pronto para o WhatsApp.
- **Estoque**: entrada por nota/lote, contagem (digita o que tem de cada sabor e o sistema ajusta), perdas,
  reserva ao confirmar, baixa ao entregar, devolução ao cancelar. Atendente não vende sem estoque; o dono
  pode forçar.
- **Clientes**: cadastro com busca de CEP, importação por planilha (CSV), contatos (VCF) ou texto colado,
  métricas por cliente (frequência, ticket médio, faturamento, lucro, "sumido").
- **Produtos e preços**: linhas, sabores, tamanhos, preço, custo e histórico de preço.
- **Painel do dono e relatórios**: vendas de hoje, lucro do mês, a receber, estoque baixo, ranking de clientes e
  sabores, exportação CSV.
- **Usuários**: dono (vê tudo), atendente (não vê custo nem lucro) e entregador.

## Como colocar no ar

Você precisa de uma conta no [Supabase](https://supabase.com) (banco e login) e de um lugar para rodar o
site. Os passos abaixo usam a Vercel, mas qualquer serviço que rode Next.js serve. O plano grátis da Vercel
(Hobby) é só para uso não comercial; para a empresa, o plano Pro custa cerca de US$ 20 por mês.

### 1. Banco de dados (Supabase)

1. Crie um projeto novo, de preferência na região **South America (São Paulo)**; em outra região, ajuste o
   `vercel.json` (passo 2.3). Guarde a senha do banco.
2. Abra **SQL Editor**, cole o conteúdo de `supabase/migrations/20261002000001_inicial.sql` e clique em
   **Run**. Depois faça o mesmo com `supabase/migrations/20261002000002_catalogo.sql` (sabores, preços e
   custos).
3. Em **Authentication → Users → Add user**, crie o seu login (e-mail e senha, marcando *Auto Confirm User*).
   **O primeiro usuário criado vira o dono.** Os outros você cadastra depois, de dentro do sistema, em
   *Mais → Usuários*.
4. Em **Authentication → Sign In / Providers**, desligue **Allow new users to sign up**. Assim ninguém cria
   conta sozinho. (Mesmo que crie, entra sem acesso até o dono liberar.)
5. Opcional, para testar com movimento: rode `supabase/demo.sql` no SQL Editor (40 lojas fictícias e 90 dias de
   pedidos). Antes de usar de verdade, rode `supabase/zerar-dados.sql`, que apaga clientes, pedidos e
   movimentos e zera o estoque, mantendo produtos, preços, usuários e configurações.

### 2. Site (Vercel)

1. Em [vercel.com](https://vercel.com), **Add New → Project** e importe este repositório do GitHub.
2. Em **Environment Variables**, cadastre as quatro variáveis abaixo (os valores ficam no Supabase):

   | Variável | Onde achar no Supabase |
   | --- | --- |
   | `NEXT_PUBLIC_SUPABASE_URL` | Project Settings → API → Project URL |
   | `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Project Settings → API Keys → Publishable key |
   | `SUPABASE_SECRET_KEY` | Project Settings → API Keys → Secret key |
   | `DATABASE_URL` | Botão **Connect** → *Transaction pooler* (porta 6543), trocando `[YOUR-PASSWORD]` pela senha do banco |

   A chave secreta e a `DATABASE_URL` dão acesso total ao banco: só cadastre na Vercel, nunca no GitHub nem em
   mensagens.
3. O `vercel.json` põe o servidor do site na região `pdx1` (Oregon, EUA), a mesma do banco da StarTop no Supabase
   (`us-west-2`). Se o banco for para outra região, troque ali: São Paulo é `gru1`.
4. Clique em **Deploy**. Quando terminar, abra o endereço no celular, entre com o login do passo 1.3 e use
   **Adicionar à tela inicial** para instalar.

### 3. Primeiros ajustes dentro do sistema

Em *Mais → Configurações*: CEP e WhatsApp da fábrica, valor da taxa de entrega (por km ou por faixa de
distância), pedido mínimo por distância, acréscimo do cartão e horário de funcionamento. Em *Produtos*, confira preços e custos.
Em *Estoque → Contagem*, lance o estoque atual de cada sabor.

### 4. Backup diário (recomendado)

O plano grátis do Supabase não guarda backup que você possa baixar. O workflow
`.github/workflows/backup.yml` faz uma cópia do banco todo dia às 3h, criptografada, e guarda por 30 dias na
aba **Actions** do GitHub. Para ligar, cadastre em **GitHub → Settings → Secrets and variables → Actions**:

- `BACKUP_DATABASE_URL`: no Supabase, **Connect** → *Session pooler* (porta 5432), com a senha do banco.
- `BACKUP_SENHA`: uma senha longa que só você sabe. Sem ela o backup não abre; guarde num lugar seguro.

Para restaurar, baixe o arquivo do backup e rode
`gpg --batch --passphrase "SENHA" -d startop-AAAA-MM-DD.sql.gz.gpg | gunzip > backup.sql`.

## Formulário de leads da Ápice (`/aplicar`)

Página pública (sem login) que qualifica quem chega dos anúncios e do Instagram antes de falar com a equipe.
Uma pergunta por tela, nome primeiro e WhatsApp por último, e no fim cada lead vai para um lugar diferente:

| Temperatura | Quando | Para onde vai |
| --- | --- | --- |
| Quente (nota 65+) | Fatura, tem verba e quer começar logo | WhatsApp abre sozinho com uma mensagem pronta que resume as respostas |
| Morno (40 a 64) | Tem potencial, mas sem pressa ou com pouca verba | Tela "vamos te chamar em até 1 dia útil" + link de agenda (se configurado) |
| Frio (até 39, ou sem verba) | Ainda não é a hora | Conteúdo gratuito e Instagram |
| Quer aprender | Quer virar gestor, não contratar | Produto/curso (ou Instagram) |

As perguntas e os pesos ficam em `lib/regras/lead.ts` (com testes em `tests/regras/lead.test.ts`). Os leads ficam na
tabela `leads` (migration `20261206000001_leads.sql`) e aparecem para o dono em *Mais → Leads da Ápice*, com nota,
respostas, canal, campanha, botão de WhatsApp e status (novo, em contato, reunião, fechou, perdido).

**Configurar na Vercel** (veja `.env.example`): `NEXT_PUBLIC_APICE_WHATSAPP` (opcional: sem ela vale o número (21) 97194-7302), links opcionais de
agenda, conteúdo e produto, e o pixel da Meta (`NEXT_PUBLIC_META_PIXEL_ID` + `META_CAPI_TOKEN`). Com o pixel ligado, o
formulário manda `PageView`, `IniciouFormulario`, `Lead` e, para lead quente, `LeadQualificado`, pelo navegador e pelo
servidor (API de Conversões) com o mesmo id, sem contar em dobro. Dá para otimizar as campanhas para `LeadQualificado`.

**Links:** na bio use `/aplicar?utm_source=ig&utm_medium=social&utm_content=link_in_bio`. Nos anúncios, em
*Parâmetros de URL*, use `utm_source=meta&utm_medium=paid&utm_campaign={{campaign.name}}&utm_term={{adset.name}}&utm_content={{ad.name}}`.
A origem da primeira visita fica guardada por 30 dias, então quem volta depois pelo link direto continua contando para a campanha.

**Endereço com o nome da Ápice:** em Vercel → Settings → Domains, adicione um endereço com "apice" no nome (por exemplo
`apice-gestao.vercel.app` ou um domínio próprio). Nesse endereço a raiz já abre o formulário e as telas do sistema de pedidos
não aparecem (voltam para o formulário). Para um domínio sem "apice" no nome, liste-o em `APICE_DOMINIOS`.

**Quem quer mesmo:** o painel marca "✅ foi pro WhatsApp" em quem tocou no botão (ou foi levado até lá) na tela final, e tem o
filtro só com esses. Precisa da migration `20261206000002_leads_clique_whatsapp.sql`; sem ela o painel abre normal, só sem a marca.

**Onde desistem:** o formulário registra até qual pergunta cada visita chegou (sem nome nem contato) e o painel mostra
quantos começaram, quantos terminaram e em qual pergunta os outros pararam. Precisa da migration
`20261206000003_leads_funil.sql`; sem ela o formulário e o painel funcionam normal, só sem esse quadro.

Proteção contra robô: campo isca, tempo mínimo de resposta e no máximo 5 envios por hora do mesmo IP (guardado só como hash).

## Formulário de leads do atacado StarTop (`/atacado`)

Página pública (sem login) para quem quer comprar caixas de açaí e baldes de sorvete direto da fábrica. Mesmo motor do
formulário da Ápice (uma pergunta por tela, WhatsApp por último, anti-robô, origem do anúncio, funil), com as cores da StarTop.
As 7 perguntas seguem o formulário de referência que o gabriel mandou: loja, freezer, caixas por semana, prazo do primeiro
pedido, de quem compra hoje, dores com fornecedor e próximo passo (degustação, entrega, mínimo ou catálogo).

| Temperatura | Quando | Para onde vai |
| --- | --- | --- |
| Quente (nota 60+) | Loja vendendo, com freezer, volume e pressa | WhatsApp da venda de caixas abre sozinho com a mensagem pronta |
| Morno (35 a 59) | Potencial, mas avaliando, sem freezer ou sem loja | "Um vendedor te chama em até 1 dia útil" + botão do WhatsApp |
| Frio (até 34) | Ainda não é a hora | Catálogo (se configurado) ou pedir o catálogo no WhatsApp, e Instagram da fábrica |

Perguntas e pesos em `lib/regras/lead-atacado.ts` (testes em `tests/regras/lead-atacado.test.ts`). Os leads ficam nas
tabelas `leads_atacado` e `leads_atacado_funil` (migration `20261213000001_leads_atacado.sql`, **rodar no Supabase antes de
divulgar o link**) e aparecem em *Mais → Leads do atacado*.

**Configurar na Vercel** (opcional): `NEXT_PUBLIC_STARTOP_WHATSAPP` (padrão (21) 96651-3432), `NEXT_PUBLIC_STARTOP_CATALOGO_URL`,
`NEXT_PUBLIC_STARTOP_INSTAGRAM`, e o pixel próprio da StarTop (`NEXT_PUBLIC_STARTOP_PIXEL_ID` + `STARTOP_META_CAPI_TOKEN`).
Sem pixel da StarTop o formulário não manda nada para a Meta (o pixel da Ápice não é usado aqui).

**Link nos anúncios:** `/atacado?utm_source=meta&utm_medium=paid&utm_campaign={{campaign.name}}&utm_term={{adset.name}}&utm_content={{ad.name}}`.

## Sala de tráfego (`/trafego`)

Painel do dono (Mais → Sala de tráfego) que lê a conta de anúncios da Meta e mostra, por objetivo (vendas, leads,
tráfego/perfil, seguidores/engajamento, reconhecimento, app): o placar de cada objetivo, o ranking dos anúncios do
mais barato ao mais caro por resultado, o gancho e a retenção de cada vídeo, os leads do formulário do atacado
ligados a cada anúncio e uma fila de decisões (pausar, escalar +20%, ajustar) com as regras do playbook. Atualiza
sozinho a cada minuto. **Só lê a conta**: pausar e mudar verba continua sendo no Gerenciador.

Para ligar, cadastre na Vercel:

| Variável | O que é |
| --- | --- |
| `META_ADS_TOKEN` | Token com permissão `ads_read` (Gerenciador de Negócios → Usuários do sistema → Gerar token, marcando `ads_read`) |
| `META_ADS_CONTAS` | Opcional. Contas a mostrar, com nome: padrão `Distribuidora StarTop=968637145589874` (conta "01", ligada ao Instagram @distribuidora_startopcostav) |
| `META_ADS_TOKEN_<id da conta>` | Opcional. Token próprio para uma conta de outro portfólio (`META_ADS_TOKEN_<id>`) |

O painel tem um seletor de contas (todas juntas ou uma por vez). Conta sem acesso aparece num aviso e não derruba
as outras.

Sem o token, o painel abre com números de exemplo (também dá para forçar com `/trafego?exemplo=1`). Para cada lead
cair no anúncio certo, use nos **Parâmetros de URL** do anúncio:
`utm_source=meta&utm_medium=paid&utm_campaign={{campaign.id}}&utm_content={{ad.id}}`.

## Desenvolvimento

Precisa de Node 22 e de um Postgres local (16 ou mais novo).

```bash
npm install
cp .env.example .env.local   # preencha; para rodar sem Supabase Auth use AUTH_DEV_EMAIL
npm run dev
```

Com `AUTH_DEV_EMAIL` o app entra direto como o usuário desse e-mail, sem tela de login. Só vale fora de
produção. Para montar um banco local igual ao do Supabase, use o mesmo script dos testes apontando para outro
nome de banco e crie um usuário com `insert into auth.users (email) values ('dono@startop.local')`.

Testes das regras de negócio (cálculo do pedido, descontos, pedido mínimo, lucro) e do banco (reserva, baixa,
devolução, venda sem estoque, duas vendas disputando a última caixa, custo congelado, auditoria):

```bash
export TEST_DATABASE_URL=postgres://postgres@localhost:5432/startop_teste
npm run db:teste   # recria o banco de teste com as migrations
npm test
npm run lint && npm run typecheck
```

O CI do GitHub roda tudo isso, carrega os dados de exemplo e faz o build a cada PR.

Organização do código:

- `supabase/migrations`: tabelas, regras de estoque e pedido (funções em SQL com trava de linha), visões de
  relatório. Toda mudança de banco entra como um arquivo novo aqui.
- `lib/regras`: regras puras em TypeScript (dinheiro em centavos, pedido, entrega, horário, importação).
- `lib/db.ts`, `lib/sessao.ts`: acesso ao banco só pelo servidor e checagem de perfil em toda página e ação.
- `app/(app)`: telas. `components`: peças de interface.

Valores em dinheiro são guardados em centavos e datas no fuso de São Paulo.

## Catálogo de pedidos para clientes (`/pedir`)

Link público para o cliente escolher os sabores, pedir e acompanhar a entrega (`/pedir/p/<código>`), sem login.
O pedido entra no sistema como **Novo** (aba *Pedidos → A confirmar*), com o selo "Catálogo"; a equipe confere preço,
taxa de entrega e estoque e confirma. Cliente novo ganha cadastro automático pelo WhatsApp. Pedido de cliente novo
vindo de anúncio (UTM paga ou fbclid) entra com origem "tráfego". Em *Mais → Catálogo para clientes*: link para
mandar e, para o dono, faturamento, ticket médio e lucro das vendas do catálogo. Antes de usar, rode
`supabase/migrations/20261216000001_catalogo_pedidos.sql`.
