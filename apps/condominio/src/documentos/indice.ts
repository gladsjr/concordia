import { createHash } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import type { ServicosIA } from "../ia.js";
import { extrairDocumento, listarDocumentos, type DocumentoExtraido } from "./extrair.js";

export interface Trecho {
  id: string;
  arquivo: string;
  titulo: string;
  pagina: number;
  texto: string;
  embedding?: number[];
}

export interface Indice {
  versao: number;
  assinatura: string;
  modeloEmbedding: string | null;
  geradoEm: string;
  documentos: Array<{ arquivo: string; titulo: string; paginas: number; paginasOcr: number }>;
  trechos: Trecho[];
}

export interface ResultadoBusca {
  arquivo: string;
  titulo: string;
  pagina: number;
  texto: string;
  pontuacao: number;
}

const VERSAO_INDICE = 1;
const TAMANHO_TRECHO = 1400;
const SOBREPOSICAO = 250;

export function assinaturaDocumentos(hashes: Array<{ arquivo: string; hash: string }>, modelo: string | null): string {
  const base = hashes.map((h) => `${h.arquivo}:${h.hash}`).join("|") + `|${modelo ?? "sem-embedding"}|v${VERSAO_INDICE}`;
  return createHash("sha256").update(base).digest("hex");
}

/** Divide o texto de cada página em trechos com sobreposição, respeitando parágrafos quando possível. */
export function dividirEmTrechos(doc: DocumentoExtraido): Trecho[] {
  const trechos: Trecho[] = [];
  for (const pagina of doc.paginas) {
    const paragrafos = pagina.texto.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
    let atual = "";
    const fechar = () => {
      if (atual.trim()) {
        trechos.push({
          id: `${doc.hash.slice(0, 12)}-p${pagina.numero}-${trechos.length}`,
          arquivo: doc.arquivo,
          titulo: doc.titulo,
          pagina: pagina.numero,
          texto: atual.trim()
        });
      }
    };
    for (const paragrafo of paragrafos) {
      for (const pedaco of quebrarLongo(paragrafo)) {
        if (atual && atual.length + pedaco.length + 2 > TAMANHO_TRECHO) {
          fechar();
          atual = atual.slice(-SOBREPOSICAO);
          const corte = atual.indexOf(" ");
          atual = corte >= 0 ? atual.slice(corte + 1) : atual;
        }
        atual = atual ? `${atual}\n\n${pedaco}` : pedaco;
      }
    }
    fechar();
  }
  return trechos;
}

function quebrarLongo(texto: string): string[] {
  if (texto.length <= TAMANHO_TRECHO) return [texto];
  const partes: string[] = [];
  let resto = texto;
  while (resto.length > TAMANHO_TRECHO) {
    let corte = resto.lastIndexOf(". ", TAMANHO_TRECHO);
    if (corte < TAMANHO_TRECHO / 2) corte = resto.lastIndexOf(" ", TAMANHO_TRECHO);
    if (corte <= 0) corte = TAMANHO_TRECHO;
    partes.push(resto.slice(0, corte + 1).trim());
    resto = resto.slice(corte + 1);
  }
  if (resto.trim()) partes.push(resto.trim());
  return partes;
}

export function textoParaEmbedding(trecho: Trecho): string {
  return `Documento: ${trecho.titulo} (página ${trecho.pagina})\n\n${trecho.texto}`;
}

export async function construirIndice(opcoes: {
  pastaDocumentos: string;
  pastaDados: string;
  ia: ServicosIA | undefined;
  modeloEmbedding: string;
  log?: (mensagem: string) => void;
}): Promise<Indice> {
  const log = opcoes.log ?? console.log;
  const arquivos = await listarDocumentos(opcoes.pastaDocumentos);
  const modelo = opcoes.ia ? opcoes.modeloEmbedding : null;
  log(`Indexando ${arquivos.length} documento(s) de ${opcoes.pastaDocumentos}`);

  const documentos: Indice["documentos"] = [];
  const trechos: Trecho[] = [];
  for (const arquivo of arquivos) {
    log(`- ${arquivo.arquivo}`);
    const doc = await extrairDocumento(arquivo, opcoes.ia, path.join(opcoes.pastaDados, "cache"), log);
    documentos.push({
      arquivo: doc.arquivo,
      titulo: doc.titulo,
      paginas: doc.paginas.length,
      paginasOcr: doc.paginas.filter((p) => p.ocr).length
    });
    trechos.push(...dividirEmTrechos(doc));
  }

  if (opcoes.ia && trechos.length > 0) {
    log(`Gerando embeddings de ${trechos.length} trecho(s)...`);
    const vetores = await opcoes.ia.embeddings(trechos.map(textoParaEmbedding));
    trechos.forEach((t, i) => (t.embedding = vetores[i]));
  }

  const indice: Indice = {
    versao: VERSAO_INDICE,
    assinatura: assinaturaDocumentos(arquivos, modelo),
    modeloEmbedding: modelo,
    geradoEm: new Date().toISOString(),
    documentos,
    trechos
  };
  await salvarIndice(opcoes.pastaDados, indice);
  log(`Índice pronto: ${trechos.length} trecho(s).`);
  return indice;
}

async function salvarIndice(pastaDados: string, indice: Indice): Promise<void> {
  await mkdir(pastaDados, { recursive: true });
  const destino = path.join(pastaDados, "indice.json");
  const temporario = `${destino}.tmp`;
  await writeFile(temporario, JSON.stringify(indice));
  await rename(temporario, destino);
}

export async function carregarIndice(pastaDados: string): Promise<Indice | undefined> {
  try {
    const indice = JSON.parse(await readFile(path.join(pastaDados, "indice.json"), "utf8")) as Indice;
    return indice.versao === VERSAO_INDICE ? indice : undefined;
  } catch {
    return undefined;
  }
}

/** Remove acentos e caixa, para a parte lexical da busca. */
export function normalizar(texto: string): string {
  return texto.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

const PALAVRAS_VAZIAS = new Set(
  "a o as os de da do das dos e em no na nos nas um uma uns umas para por pelo pela com sem que qual quais quem como onde quando se ao aos ou eu meu minha posso pode sobre e é sao ser ter tem esta este isso essa esse".split(" ")
);

function termos(texto: string): string[] {
  return normalizar(texto)
    .split(/[^a-z0-9º°]+/)
    .filter((t) => t.length > 1 && !PALAVRAS_VAZIAS.has(t));
}

function cosseno(a: number[], b: number[]): number {
  let produto = 0;
  let normaA = 0;
  let normaB = 0;
  for (let i = 0; i < a.length; i++) {
    produto += a[i] * b[i];
    normaA += a[i] * a[i];
    normaB += b[i] * b[i];
  }
  return normaA && normaB ? produto / Math.sqrt(normaA * normaB) : 0;
}

export class Buscador {
  private readonly frequenciaDocumento = new Map<string, number>();
  private readonly termosPorTrecho: Array<Set<string>>;

  constructor(private readonly indice: Indice, private readonly ia: ServicosIA | undefined) {
    this.termosPorTrecho = indice.trechos.map((t) => new Set(termos(`${t.titulo} ${t.texto}`)));
    for (const conjunto of this.termosPorTrecho) {
      for (const termo of conjunto) this.frequenciaDocumento.set(termo, (this.frequenciaDocumento.get(termo) ?? 0) + 1);
    }
  }

  get documentos() {
    return this.indice.documentos;
  }

  get totalTrechos() {
    return this.indice.trechos.length;
  }

  /** Busca híbrida: similaridade semântica (embeddings) + sobreposição de termos ponderada por raridade. */
  async buscar(consulta: string, limite = 6): Promise<ResultadoBusca[]> {
    const trechos = this.indice.trechos;
    if (trechos.length === 0 || !consulta.trim()) return [];

    const termosConsulta = [...new Set(termos(consulta))];
    const total = trechos.length;
    const pesos = termosConsulta.map((t) => Math.log(1 + total / (1 + (this.frequenciaDocumento.get(t) ?? 0))));
    const pesoMaximo = pesos.reduce((s, p) => s + p, 0) || 1;

    let vetorConsulta: number[] | undefined;
    if (this.ia && this.indice.modeloEmbedding && trechos[0]?.embedding) {
      [vetorConsulta] = await this.ia.embeddings([consulta]);
    }

    const pontuados = trechos.map((trecho, i) => {
      const conjunto = this.termosPorTrecho[i];
      let lexical = 0;
      termosConsulta.forEach((t, j) => {
        if (conjunto.has(t)) lexical += pesos[j];
      });
      lexical /= pesoMaximo;
      const semantico = vetorConsulta && trecho.embedding ? cosseno(vetorConsulta, trecho.embedding) : 0;
      const pontuacao = vetorConsulta ? semantico + 0.25 * lexical : lexical;
      return { trecho, pontuacao };
    });

    return pontuados
      .filter((p) => p.pontuacao > 0)
      .sort((a, b) => b.pontuacao - a.pontuacao)
      .slice(0, limite)
      .map(({ trecho, pontuacao }) => ({
        arquivo: trecho.arquivo,
        titulo: trecho.titulo,
        pagina: trecho.pagina,
        texto: trecho.texto,
        pontuacao: Number(pontuacao.toFixed(4))
      }));
  }
}
