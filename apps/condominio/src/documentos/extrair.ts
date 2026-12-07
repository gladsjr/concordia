import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { extractText, getDocumentProxy, renderPageAsImage } from "unpdf";
import type { ServicosIA } from "../ia.js";

export interface Pagina {
  numero: number;
  texto: string;
  ocr: boolean;
}

export interface DocumentoExtraido {
  arquivo: string;
  titulo: string;
  hash: string;
  paginas: Pagina[];
  /** Páginas digitalizadas que ficaram sem OCR por falta de chave da OpenAI. */
  paginasSemOcr?: number;
}

const EXTENSOES = new Set([".pdf", ".md", ".txt"]);
const IGNORADOS = new Set(["leia-me.md", "readme.md"]);
/** Abaixo disso, a página é tratada como digitalizada e vai para OCR. */
const MINIMO_CARACTERES_TEXTO = 80;
const VERSAO_CACHE = 1;

export interface ArquivoDocumento {
  arquivo: string;
  caminho: string;
  hash: string;
}

export async function listarDocumentos(pasta: string): Promise<ArquivoDocumento[]> {
  let nomes: string[];
  try {
    nomes = await readdir(pasta);
  } catch {
    return [];
  }
  const arquivos: ArquivoDocumento[] = [];
  for (const nome of nomes.sort((a, b) => a.localeCompare(b, "pt-BR"))) {
    if (nome.startsWith(".") || IGNORADOS.has(nome.toLowerCase())) continue;
    if (!EXTENSOES.has(path.extname(nome).toLowerCase())) continue;
    const caminho = path.join(pasta, nome);
    const conteudo = await readFile(caminho);
    arquivos.push({ arquivo: nome, caminho, hash: createHash("sha256").update(conteudo).digest("hex") });
  }
  return arquivos;
}

export function tituloDoArquivo(arquivo: string): string {
  return path.basename(arquivo, path.extname(arquivo)).replace(/[_]+/g, " ").trim();
}

export async function extrairDocumento(
  doc: ArquivoDocumento,
  ia: ServicosIA | undefined,
  pastaCache: string,
  log: (mensagem: string) => void = console.log
): Promise<DocumentoExtraido> {
  const caminhoCache = path.join(pastaCache, `${doc.hash}.json`);
  try {
    const cache = JSON.parse(await readFile(caminhoCache, "utf8")) as DocumentoExtraido & { versao?: number };
    const incompleto = Boolean(cache.paginasSemOcr) && ia !== undefined;
    if (cache.versao === VERSAO_CACHE && !incompleto) {
      return { ...cache, arquivo: doc.arquivo, titulo: tituloDoArquivo(doc.arquivo) };
    }
  } catch {
    // sem cache: extrai
  }

  const titulo = tituloDoArquivo(doc.arquivo);
  const extensao = path.extname(doc.arquivo).toLowerCase();
  let paginas: Pagina[];
  let paginasSemOcr = 0;

  if (extensao === ".pdf") {
    ({ paginas, paginasSemOcr } = await extrairPdf(doc, titulo, ia, log));
  } else {
    const texto = await readFile(doc.caminho, "utf8");
    paginas = [{ numero: 1, texto: texto.trim(), ocr: false }];
  }

  const resultado: DocumentoExtraido = { arquivo: doc.arquivo, titulo, hash: doc.hash, paginas, paginasSemOcr };
  await mkdir(pastaCache, { recursive: true });
  await writeFile(caminhoCache, JSON.stringify({ versao: VERSAO_CACHE, ...resultado }, null, 1));
  return resultado;
}

async function extrairPdf(
  doc: ArquivoDocumento,
  titulo: string,
  ia: ServicosIA | undefined,
  log: (mensagem: string) => void
): Promise<{ paginas: Pagina[]; paginasSemOcr: number }> {
  const dados = new Uint8Array(await readFile(doc.caminho));
  const pdf = await getDocumentProxy(dados);
  const { totalPages, text } = await extractText(pdf, { mergePages: false });
  const paginas: Pagina[] = text.map((t, i) => ({ numero: i + 1, texto: limparTexto(t), ocr: false }));

  const digitalizadas = paginas.filter((p) => p.texto.length < MINIMO_CARACTERES_TEXTO);
  if (digitalizadas.length === 0) return { paginas, paginasSemOcr: 0 };

  if (!ia) {
    log(`  ${doc.arquivo}: ${digitalizadas.length} página(s) digitalizada(s) ignoradas (sem OPENAI_API_KEY para OCR).`);
    return { paginas: paginas.filter((p) => p.texto.length > 0), paginasSemOcr: digitalizadas.length };
  }

  log(`  ${doc.arquivo}: OCR de ${digitalizadas.length} de ${totalPages} página(s)...`);
  await emParalelo(digitalizadas, 4, async (pagina) => {
    const imagem = await renderPageAsImage(pdf, pagina.numero, {
      canvasImport: () => import("@napi-rs/canvas"),
      width: 1600,
      format: "jpeg",
      quality: 0.85,
      toDataURL: true
    });
    pagina.texto = limparTexto(await ia.transcreverPagina(imagem, `${titulo}, página ${pagina.numero} de ${totalPages}`));
    pagina.ocr = true;
    log(`    página ${pagina.numero} transcrita`);
  });
  return { paginas: paginas.filter((p) => p.texto.length > 0), paginasSemOcr: 0 };
}

function limparTexto(texto: string): string {
  return texto
    .replace(/\r/g, "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

async function emParalelo<T>(itens: T[], limite: number, tarefa: (item: T) => Promise<void>): Promise<void> {
  let proximo = 0;
  const trabalhadores = Array.from({ length: Math.min(limite, itens.length) }, async () => {
    while (proximo < itens.length) {
      const item = itens[proximo++];
      await tarefa(item);
    }
  });
  await Promise.all(trabalhadores);
}
