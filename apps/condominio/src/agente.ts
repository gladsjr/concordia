import type { Config } from "./config.js";
import type { ResultadoBusca } from "./documentos/indice.js";
import type { ServicosIA } from "./ia.js";

export const NOME_FERRAMENTA = "buscar_documentos";

const DESCRICAO_FERRAMENTA =
  "Busca trechos nos documentos oficiais do condomínio (convenção, regimento interno, atas de assembleia, " +
  "comunicados e editais). Use sempre antes de responder qualquer pergunta sobre regras, decisões, prazos, " +
  "valores, eleições ou funcionamento do condomínio. Faça consultas curtas e específicas; se a primeira não " +
  "trouxer o que precisa, tente outras palavras.";

const PARAMETROS_FERRAMENTA = {
  type: "object",
  properties: {
    consulta: {
      type: "string",
      description: "O que procurar, em português, com as palavras que provavelmente aparecem no documento."
    }
  },
  required: ["consulta"],
  additionalProperties: false
};

export function ferramentaResponses() {
  return [
    { type: "function", name: NOME_FERRAMENTA, description: DESCRICAO_FERRAMENTA, parameters: PARAMETROS_FERRAMENTA, strict: true }
  ];
}

export function ferramentaRealtime() {
  return [{ type: "function", name: NOME_FERRAMENTA, description: DESCRICAO_FERRAMENTA, parameters: PARAMETROS_FERRAMENTA }];
}

function instrucoesBase(config: Config, documentos: Array<{ titulo: string }>): string {
  const lista = documentos.length ? documentos.map((d) => `- ${d.titulo}`).join("\n") : "- (nenhum documento indexado ainda)";
  return [
    `Você é o assistente ${config.nomeCondominio}. Responde dúvidas de moradores com base nos documentos oficiais do condomínio.`,
    "",
    "Regras:",
    `- Para qualquer pergunta sobre o condomínio, chame a ferramenta ${NOME_FERRAMENTA} antes de responder. Pode chamá-la mais de uma vez.`,
    "- Responda só com o que estiver nos trechos encontrados. Se os documentos não tratam do assunto, diga isso com clareza e sugira procurar a administração ou o síndico. Nunca invente regras, valores, datas ou nomes.",
    "- Cite a fonte de forma natural (por exemplo: \"segundo o Regimento Interno, item 1.4\" ou \"a ata da AGE de 29/09/2026 registra que...\").",
    "- Quando documentos divergirem, prefira o mais recente e explique a diferença. A minuta da futura convenção ainda não está em vigor: deixe isso claro ao citá-la.",
    "- Não exponha dados pessoais de moradores (telefones, e-mails, CPF, unidade de terceiros) além do que for necessário para responder.",
    "- Você não dá parecer jurídico; para disputas, oriente procurar a administração.",
    "- Responda em português do Brasil, com linguagem simples.",
    "",
    "Documentos disponíveis:",
    lista
  ].join("\n");
}

export function instrucoesTexto(config: Config, documentos: Array<{ titulo: string }>): string {
  return `${instrucoesBase(config, documentos)}\n\nFormato: respostas curtas e diretas (até 2 parágrafos ou uma lista curta). Use markdown simples quando ajudar.`;
}

export function instrucoesVoz(config: Config, documentos: Array<{ titulo: string }>): string {
  return (
    `${instrucoesBase(config, documentos)}\n\n` +
    "Você está numa conversa por voz pelo celular. Fale de forma natural, calorosa e objetiva, em frases curtas, " +
    "no máximo três ou quatro frases por resposta, a não ser que peçam detalhes. Não leia listas longas nem números de página; " +
    "cite só o nome do documento. Antes de buscar, diga algo breve como \"Deixa eu verificar nos documentos\". " +
    "Se não entender o áudio, peça para repetir."
  );
}

export function sessaoVoz(config: Config, documentos: Array<{ titulo: string }>): Record<string, unknown> {
  return {
    type: "realtime",
    model: config.modeloVoz,
    instructions: instrucoesVoz(config, documentos),
    output_modalities: ["audio"],
    audio: {
      input: {
        transcription: { model: config.modeloTranscricao, language: "pt" },
        noise_reduction: { type: "near_field" },
        turn_detection: { type: "semantic_vad", eagerness: "auto" }
      },
      output: { voice: config.voz }
    },
    tools: ferramentaRealtime(),
    tool_choice: "auto"
  };
}

export function formatarResultados(resultados: ResultadoBusca[]): string {
  if (resultados.length === 0) {
    return JSON.stringify({ resultados: [], observacao: "Nada encontrado. Tente outras palavras ou diga que os documentos não tratam do assunto." });
  }
  return JSON.stringify({
    resultados: resultados.map((r) => ({ documento: r.titulo, pagina: r.pagina, trecho: r.texto }))
  });
}

export interface MensagemChat {
  papel: "usuario" | "assistente";
  texto: string;
}

export interface Fonte {
  arquivo: string;
  titulo: string;
  pagina: number;
}

export async function conversarPorTexto(opcoes: {
  ia: ServicosIA;
  config: Config;
  documentos: Array<{ titulo: string }>;
  buscar: (consulta: string) => Promise<ResultadoBusca[]>;
  historico: MensagemChat[];
  maxBuscas?: number;
}): Promise<{ resposta: string; fontes: Fonte[]; buscas: string[] }> {
  const maxBuscas = opcoes.maxBuscas ?? 4;
  const instrucoes = instrucoesTexto(opcoes.config, opcoes.documentos);
  const ferramentas = ferramentaResponses();
  const fontes = new Map<string, Fonte>();
  const buscas: string[] = [];

  let entrada: unknown[] = opcoes.historico.map((m) => ({
    role: m.papel === "usuario" ? "user" : "assistant",
    content: m.texto
  }));
  let anterior: string | undefined;

  for (let rodada = 0; rodada <= maxBuscas; rodada++) {
    const resposta = await opcoes.ia.responder({ instrucoes, entrada, ferramentas, respostaAnteriorId: anterior });
    if (resposta.chamadas.length === 0 || rodada === maxBuscas) {
      return { resposta: resposta.texto.trim(), fontes: [...fontes.values()], buscas };
    }
    const saidas: unknown[] = [];
    for (const chamada of resposta.chamadas) {
      let saida: string;
      if (chamada.nome !== NOME_FERRAMENTA) {
        saida = JSON.stringify({ erro: `Ferramenta desconhecida: ${chamada.nome}` });
      } else {
        const consulta = lerConsulta(chamada.argumentos);
        buscas.push(consulta);
        const resultados = await opcoes.buscar(consulta);
        for (const r of resultados.slice(0, 4)) fontes.set(`${r.arquivo}#${r.pagina}`, { arquivo: r.arquivo, titulo: r.titulo, pagina: r.pagina });
        saida = formatarResultados(resultados);
      }
      saidas.push({ type: "function_call_output", call_id: chamada.callId, output: saida });
    }
    entrada = saidas;
    anterior = resposta.id;
  }
  return { resposta: "", fontes: [...fontes.values()], buscas };
}

export function lerConsulta(argumentos: string): string {
  try {
    const valor = (JSON.parse(argumentos) as { consulta?: unknown }).consulta;
    return typeof valor === "string" ? valor : "";
  } catch {
    return "";
  }
}
