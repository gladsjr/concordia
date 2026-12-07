import { lerConfig } from "./config.js";
import { construirIndice } from "./documentos/indice.js";
import { criarServicosOpenAI } from "./ia.js";

const config = lerConfig();
if (!config.openaiApiKey) {
  console.error("Defina OPENAI_API_KEY (nos Secrets do Replit ou no .env) para indexar com OCR e embeddings.");
  process.exit(1);
}

const ia = criarServicosOpenAI({
  apiKey: config.openaiApiKey,
  modeloTexto: config.modeloTexto,
  modeloOcr: config.modeloOcr,
  modeloEmbedding: config.modeloEmbedding
});

const indice = await construirIndice({
  pastaDocumentos: config.pastaDocumentos,
  pastaDados: config.pastaDados,
  ia,
  modeloEmbedding: config.modeloEmbedding
});

console.log("\nResumo:");
for (const doc of indice.documentos) {
  console.log(`- ${doc.titulo}: ${doc.paginas} página(s)${doc.paginasOcr ? `, ${doc.paginasOcr} via OCR` : ""}`);
}
