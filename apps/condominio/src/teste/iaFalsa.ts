import type { RespostaEntrada, RespostaSaida, ServicosIA } from "../ia.js";

/** Embedding determinístico por "saco de palavras" com hashing: suficiente para testar a busca sem rede. */
export function embeddingFalso(texto: string): number[] {
  const vetor = new Array(64).fill(0);
  for (const palavra of texto.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().split(/[^a-z0-9]+/)) {
    if (palavra.length < 3) continue;
    let h = 0;
    for (const c of palavra) h = (h * 31 + c.charCodeAt(0)) >>> 0;
    vetor[h % 64] += 1;
  }
  return vetor;
}

export class IAFalsa implements ServicosIA {
  chamadasResponder: RespostaEntrada[] = [];
  sessoesVoz: Array<Record<string, unknown>> = [];
  roteiro: RespostaSaida[] = [];

  async embeddings(textos: string[]) {
    return textos.map(embeddingFalso);
  }

  async transcreverPagina() {
    return "Art. 1º Texto transcrito por OCR.";
  }

  async responder(entrada: RespostaEntrada): Promise<RespostaSaida> {
    this.chamadasResponder.push(entrada);
    const proxima = this.roteiro.shift();
    if (!proxima) throw new Error("roteiro vazio");
    return proxima;
  }

  async criarSessaoVoz(sessao: Record<string, unknown>) {
    this.sessoesVoz.push(sessao);
    return { valor: "ek_teste", expiraEm: 123 };
  }
}
