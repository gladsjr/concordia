import OpenAI from "openai";

/**
 * Tudo o que o assistente usa da OpenAI passa por esta interface,
 * para que os testes rodem com uma implementação falsa.
 */
export interface ServicosIA {
  embeddings(textos: string[]): Promise<number[][]>;
  transcreverPagina(imagemDataUrl: string, contexto: string): Promise<string>;
  responder(entrada: RespostaEntrada): Promise<RespostaSaida>;
  criarSessaoVoz(sessao: Record<string, unknown>): Promise<{ valor: string; expiraEm: number }>;
}

export interface ChamadaFuncao {
  callId: string;
  nome: string;
  argumentos: string;
}

export interface RespostaEntrada {
  instrucoes: string;
  entrada: unknown[];
  ferramentas: unknown[];
  respostaAnteriorId?: string;
}

export interface RespostaSaida {
  id: string;
  texto: string;
  chamadas: ChamadaFuncao[];
}

export function criarServicosOpenAI(opcoes: {
  apiKey: string;
  modeloTexto: string;
  modeloOcr: string;
  modeloEmbedding: string;
}): ServicosIA {
  const cliente = new OpenAI({ apiKey: opcoes.apiKey });

  return {
    async embeddings(textos) {
      const resultado: number[][] = [];
      for (let i = 0; i < textos.length; i += 96) {
        const lote = textos.slice(i, i + 96);
        const resposta = await cliente.embeddings.create({ model: opcoes.modeloEmbedding, input: lote });
        for (const item of resposta.data.sort((a, b) => a.index - b.index)) {
          resultado.push(item.embedding);
        }
      }
      return resultado;
    },

    async transcreverPagina(imagemDataUrl, contexto) {
      const resposta = await cliente.responses.create({
        model: opcoes.modeloOcr,
        reasoning: { effort: "low" },
        input: [
          {
            role: "user",
            content: [
              {
                type: "input_text",
                text:
                  `Esta é uma página digitalizada de um documento de condomínio (${contexto}). ` +
                  "Transcreva integralmente o texto da página, em português, na ordem de leitura. " +
                  "Preserve números de artigos, parágrafos, incisos, datas, valores e nomes exatamente como aparecem. " +
                  "Não resuma nem comente. Marque assinaturas, rubricas e carimbos como [assinatura] ou [carimbo]. " +
                  "Se algum trecho estiver ilegível, escreva [ilegível]. Responda apenas com a transcrição."
              },
              { type: "input_image", image_url: imagemDataUrl, detail: "high" }
            ]
          }
        ]
      });
      return resposta.output_text.trim();
    },

    async responder(entrada) {
      const resposta = await cliente.responses.create({
        model: opcoes.modeloTexto,
        instructions: entrada.instrucoes,
        input: entrada.entrada as OpenAI.Responses.ResponseInput,
        tools: entrada.ferramentas as OpenAI.Responses.Tool[],
        previous_response_id: entrada.respostaAnteriorId,
        reasoning: { effort: "low" }
      });
      const chamadas: ChamadaFuncao[] = [];
      for (const item of resposta.output) {
        if (item.type === "function_call") {
          chamadas.push({ callId: item.call_id, nome: item.name, argumentos: item.arguments });
        }
      }
      return { id: resposta.id, texto: resposta.output_text, chamadas };
    },

    async criarSessaoVoz(sessao) {
      const resposta = await cliente.realtime.clientSecrets.create({
        expires_after: { anchor: "created_at", seconds: 600 },
        session: sessao as unknown as OpenAI.Realtime.RealtimeSessionCreateRequest
      });
      return { valor: resposta.value, expiraEm: resposta.expires_at };
    }
  };
}
