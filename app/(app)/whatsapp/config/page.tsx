import Link from "next/link";
import { headers } from "next/headers";
import { AreaTexto, Aviso, Botao, Campo, Cartao, Pagina, Secao } from "@/components/ui";
import { ENCERRAMENTO } from "@/lib/regras/whatsapp";
import { exigirDono } from "@/lib/sessao";
import { statusDoModelo } from "@/lib/whatsapp/api";
import { contarEsperando, lerConfigWhatsapp } from "@/lib/whatsapp/processar";
import { responderQuemEspera, salvarConfigWhatsapp } from "../acoes";

// "Responder quem está esperando" continua depois da página abrir
export const maxDuration = 300;
export const metadata = { title: "Robô do WhatsApp" };

const VARIAVEIS: { nome: string; para: string; obrigatoria: boolean }[] = [
  { nome: "WHATSAPP_TOKEN", para: "Token permanente do usuário do sistema (Meta)", obrigatoria: true },
  { nome: "WHATSAPP_PHONE_NUMBER_ID", para: "Id do número no Gerenciador do WhatsApp", obrigatoria: true },
  { nome: "WHATSAPP_APP_SECRET", para: "Chave secreta do app da Meta (confere o webhook)", obrigatoria: true },
  { nome: "WHATSAPP_VERIFY_TOKEN", para: "Palavra do cadastro do webhook", obrigatoria: true },
  { nome: "ANTHROPIC_API_KEY", para: "IA que escreve as respostas (Claude)", obrigatoria: true },
  { nome: "TRANSCRICAO_CHAVE", para: "Entender áudios (Groq, cota grátis)", obrigatoria: false },
  { nome: "CRON_SECRET", para: "Follow-up diário (cron da Vercel)", obrigatoria: false },
];

const MODELOS_SUGERIDOS = [
  {
    nome: "boas_vindas_verao",
    texto: "Oi {{1}}, tudo bem? Aqui é da StarTop Açaí Costa Verde 💜 Vi que você se interessou pelas caixas de açaí e sorvete para a sua loja. Neste verão, o 1º pedido com entrega e 30 caixas ou mais ganha R$ 40 de desconto, além da promoção do açaí a partir de 10 caixas. Quer que eu te mande o catálogo?",
  },
  { nome: "retomar_conversa_1", texto: "Oi, {{1}}! Passando para saber se ficou alguma dúvida sobre as caixas de açaí e sorvete da StarTop. Posso te ajudar a montar o primeiro pedido?" },
  { nome: "retomar_conversa_2", texto: "Oi, {{1}}! Quer que eu te mande os sabores de açaí e sorvete que mais saem nas lojas da Costa Verde? É só responder esta mensagem 🙂" },
  { nome: "retomar_conversa_3", texto: "Oi, {{1}}! Lembrando que na StarTop o pedido é feito pelo celular, com 1 dia de antecedência, e você paga só na entrega. Posso te ajudar a fazer o seu?" },
];

export default async function ConfigRobo({ searchParams }: PageProps<"/whatsapp/config">) {
  await exigirDono();
  const sp = await searchParams;
  const [cfg, esperando, encerramento] = await Promise.all([lerConfigWhatsapp(), contarEsperando(), statusDoModelo(ENCERRAMENTO.modelo)]);
  const h = await headers();
  const site = `${h.get("x-forwarded-proto") ?? "https"}://${h.get("host") ?? ""}`;

  return (
    <Pagina
      titulo="Robô do WhatsApp"
      voltar="/whatsapp"
      acao={
        <Link href="/whatsapp/simular" className="whitespace-nowrap rounded-xl px-3 py-2 text-sm font-medium text-violet-200 ring-1 ring-violet-400/40">
          🧪 Simular cliente
        </Link>
      }
    >
      {sp.salvo && (
        <div className="mb-3">
          <Aviso tipo="ok">Salvo.</Aviso>
        </div>
      )}
      {sp.respondendo ? (
        <div className="mb-3">
          <Aviso tipo="ok">O robô está respondendo quem estava esperando. Acompanhe em WhatsApp.</Aviso>
        </div>
      ) : (
        esperando > 0 && (
          <Cartao className="mb-3 space-y-2">
            <p className="text-sm">
              <b>{esperando === 1 ? "1 cliente escreveu" : `${esperando} clientes escreveram`}</b> nas últimas 23 h e o robô não respondeu. Se faltou saldo na IA, ponha o saldo primeiro.
            </p>
            <form action={responderQuemEspera}>
              <Botao>Responder quem está esperando</Botao>
            </form>
          </Cartao>
        )
      )}
      <form action={salvarConfigWhatsapp}>
        <Secao titulo="Ligar">
          <Cartao className="space-y-3">
            <label className="flex items-center gap-3">
              <input type="checkbox" name="robo_ligado" defaultChecked={cfg.robo_ligado} className="h-5 w-5" />
              <span>
                <span className="block font-medium">Vendedor respondendo 24 h</span>
                <span className="block text-sm text-white/50">Desligado: as mensagens só chegam na tela e no celular da equipe.</span>
              </span>
            </label>
            <label className="flex items-center gap-3">
              <input type="checkbox" name="followup_ligado" defaultChecked={cfg.followup_ligado} className="h-5 w-5" />
              <span>
                <span className="block font-medium">Follow-up diário (10 h)</span>
                <span className="block text-sm text-white/50">1 mensagem por dia para quem parou de responder, e primeiro contato com quem preencheu o formulário. No 2º contato sem resposta vai a mensagem de encerramento, que é a última até o cliente escrever.</span>
              </span>
            </label>
            <div className="grid grid-cols-2 gap-3">
              <Campo rotulo="Máximo de follow-ups (365 = até responder)" name="followup_max" type="number" min={0} max={365} defaultValue={cfg.followup_max} />
              <Campo rotulo="Pausa quando a equipe responde (h)" name="pausa_equipe_horas" type="number" min={0} max={720} defaultValue={cfg.pausa_equipe_horas} />
            </div>
          </Cartao>
        </Secao>
        <Secao titulo="Degustação">
          <Cartao className="space-y-3">
            <label className="flex items-center gap-3">
              <input type="checkbox" name="degustacao_ligada" defaultChecked={cfg.degustacao_ligada} className="h-5 w-5" />
              <span>
                <span className="block font-medium">Vendedor anota degustação</span>
                <span className="block text-sm text-white/50">Só quando o cliente pedir para provar: ele não oferece. Anota o interesse e o endereço. A equipe entra em contato e marca o dia em WhatsApp → Degustações.</span>
              </span>
            </label>
            <AreaTexto rotulo="Quando e onde a equipe faz degustação" name="degustacao_regras" rows={3} defaultValue={cfg.degustacao_regras} />
          </Cartao>
        </Secao>
        <Secao titulo="Saldo da IA (Anthropic)">
          <Cartao className="space-y-3">
            <p className="text-sm">
              Gasto estimado: <b>US$ {cfg.ia_gasto_usd.toFixed(2)}</b> de US$ {cfg.ia_saldo_usd.toFixed(2)}
              {cfg.ia_saldo_usd > 0 && <> · restam cerca de <b>US$ {Math.max(0, cfg.ia_saldo_usd - cfg.ia_gasto_usd).toFixed(2)}</b></>}
            </p>
            <p className="text-sm text-white/50">Apita no celular quando restar cerca de US$ 1 e quando acabar. É estimativa pelo preço de tabela; o valor exato fica na conta da Anthropic.</p>
            <Campo rotulo="Saldo colocado (US$)" name="ia_saldo_usd" type="number" step="0.01" min={0} defaultValue={cfg.ia_saldo_usd} />
            <label className="flex items-center gap-3">
              <input type="checkbox" name="ia_zerar" className="h-5 w-5" />
              <span className="text-sm">Zerar o gasto (coloquei saldo novo)</span>
            </label>
          </Cartao>
        </Secao>
        <Secao titulo="Número da Meta">
          <Cartao>
            <Campo
              rotulo="Id do número (Phone Number ID). Vazio = o da Vercel"
              name="phone_number_id"
              inputMode="numeric"
              defaultValue={cfg.phone_number_id ?? ""}
            />
          </Cartao>
        </Secao>
        <Secao titulo="Rota emergencial">
          <Cartao className="space-y-3">
            <label className="flex items-center gap-3">
              <input type="checkbox" name="emergencial_ligada" defaultChecked={cfg.emergencial_ligada} className="h-5 w-5" />
              <span>
                <span className="block font-medium">Vendedor oferece rota emergencial</span>
                <span className="block text-sm text-white/50">
                  Só em caso extremo: cliente zerado que não pode esperar o dia de rota. Entrega abaixo do mínimo com taxa mais alta; a equipe confirma antes.
                </span>
              </span>
            </label>
            <div className="grid grid-cols-2 gap-3">
              {["Até 20 km (R$)", "20 a 50 km (R$)", "50 a 90 km (R$)", "Acima de 90 km (R$)"].map((rotulo, i) => (
                <Campo
                  key={rotulo}
                  rotulo={rotulo}
                  name={`emergencial_${i}`}
                  type="number"
                  min={0}
                  max={5000}
                  defaultValue={Math.round((cfg.emergencial_faixas[i]?.valor_centavos ?? [6000, 10000, 15000, 20000][i]) / 100)}
                />
              ))}
            </div>
          </Cartao>
        </Secao>
        <Secao titulo="Instruções para o vendedor">
          <Cartao>
            <AreaTexto
              rotulo="Regras, promoções e respostas que ele deve seguir"
              name="instrucoes"
              rows={6}
              defaultValue={cfg.instrucoes}
              placeholder="Ex.: Esta semana, quem pedir 10 caixas ganha 1 de Ninho. Não atendemos Paraty."
            />
          </Cartao>
        </Secao>
        <Secao titulo="Modelos aprovados (Meta)">
          <Cartao className="space-y-3">
            <Campo rotulo="Modelos de follow-up, em rodízio (separados por vírgula)" name="followup_modelos" defaultValue={cfg.followup_modelos} />
            <div className="grid grid-cols-2 gap-3">
              <Campo rotulo="Modelo para quem veio do formulário" name="modelo_formulario" defaultValue={cfg.modelo_formulario} />
              <Campo rotulo="Idioma dos modelos" name="modelo_idioma" defaultValue={cfg.modelo_idioma} />
            </div>
            <Campo rotulo="Modelo de IA" name="modelo_ia" defaultValue={cfg.modelo_ia} dica="claude-opus-5-5 (melhor), claude-sonnet-5-6 (metade do preço) ou claude-haiku-5-5 (o mais barato)." />
          </Cartao>
        </Secao>
        <Botao grande className="mb-6 w-full">
          Salvar
        </Botao>
      </form>

      <Secao titulo="Conexão">
        <Cartao className="space-y-2 text-sm">
          <div>
            Webhook (no app da Meta): <code className="break-all text-amarelo">{site}/api/whatsapp/webhook</code>
          </div>
          {VARIAVEIS.map((v) => (
            <div key={v.nome} className="flex items-start justify-between gap-2">
              <span>
                <code>{v.nome}</code>
                <span className="block text-white/50">{v.para}</span>
              </span>
              <span>{process.env[v.nome] ? "✅" : v.obrigatoria ? "❌ falta" : "— opcional"}</span>
            </div>
          ))}
        </Cartao>
      </Secao>
      <Secao titulo="Mensagem de encerramento">
        <Cartao className="space-y-1 text-sm">
          <div className="text-white/75">{ENCERRAMENTO.corpo}</div>
          <p>
            Situação na Meta: <b>{encerramento === "APPROVED" ? "aprovada" : encerramento === "PENDING" ? "em análise" : encerramento === "REJECTED" ? "recusada" : encerramento}</b>
          </p>
          <p className="text-white/50">O sistema cadastra a mensagem sozinho no follow-up das 10 h. Enquanto a Meta não aprovar, seguem os outros modelos.</p>
        </Cartao>
      </Secao>
      <Secao titulo="Textos sugeridos para cadastrar os modelos (categoria Marketing)">
        <Cartao className="space-y-3 text-sm">
          {MODELOS_SUGERIDOS.map((m) => (
            <div key={m.nome}>
              <code className="text-amarelo">{m.nome}</code>
              <div className="text-white/75">{m.texto}</div>
            </div>
          ))}
        </Cartao>
      </Secao>
    </Pagina>
  );
}
