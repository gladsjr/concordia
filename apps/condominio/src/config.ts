import { config as carregarEnv } from "dotenv";
import path from "node:path";
import { fileURLToPath } from "node:url";

const raizApp = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const raizRepo = path.resolve(raizApp, "../..");

// .env do app tem prioridade; depois o .env da raiz do repositório.
carregarEnv({ path: path.join(raizApp, ".env") });
carregarEnv({ path: path.join(raizRepo, ".env") });

function texto(nome: string, padrao: string): string {
  const valor = process.env[nome]?.trim();
  return valor ? valor : padrao;
}

function inteiro(nome: string, padrao: number): number {
  const valor = Number(process.env[nome]);
  return Number.isFinite(valor) && valor > 0 ? valor : padrao;
}

export interface Config {
  porta: number;
  openaiApiKey: string | undefined;
  nomeCondominio: string;
  pastaDocumentos: string;
  pastaDados: string;
  pastaPublica: string;
  modeloTexto: string;
  modeloVoz: string;
  voz: string;
  modeloTranscricao: string;
  modeloOcr: string;
  modeloEmbedding: string;
  codigoAcesso: string | undefined;
  limiteChatPorHora: number;
  limiteVozPorHora: number;
  proxiesConfiaveis: number;
}

export function lerConfig(): Config {
  return {
    porta: inteiro("CONDOMINIO_PORT", inteiro("PORT", 3000)),
    openaiApiKey: process.env.OPENAI_API_KEY?.trim() || undefined,
    nomeCondominio: texto("CONDOMINIO_NOME", "do condomínio"),
    pastaDocumentos: path.resolve(raizApp, texto("CONDOMINIO_DOCUMENTOS", "documentos")),
    pastaDados: path.resolve(raizApp, texto("CONDOMINIO_DADOS", "data")),
    pastaPublica: path.join(raizApp, "public"),
    modeloTexto: texto("CONDOMINIO_MODELO_TEXTO", "gpt-5.4-mini"),
    modeloVoz: texto("CONDOMINIO_MODELO_VOZ", "gpt-realtime-2.1"),
    voz: texto("CONDOMINIO_VOZ", "marin"),
    modeloTranscricao: texto("CONDOMINIO_MODELO_TRANSCRICAO", "gpt-4o-mini-transcribe"),
    modeloOcr: texto("CONDOMINIO_MODELO_OCR", "gpt-5.4-mini"),
    modeloEmbedding: texto("CONDOMINIO_MODELO_EMBEDDING", "text-embedding-3-small"),
    codigoAcesso: process.env.CONDOMINIO_CODIGO_ACESSO?.trim() || undefined,
    limiteChatPorHora: inteiro("CONDOMINIO_LIMITE_CHAT_HORA", 60),
    limiteVozPorHora: inteiro("CONDOMINIO_LIMITE_VOZ_HORA", 15),
    // Saltos de proxy confiáveis à frente do app (Replit = 1). Usado para achar o IP real no limite por IP.
    proxiesConfiaveis: Number.parseInt(process.env.CONDOMINIO_PROXIES ?? "1", 10) || 0
  };
}
