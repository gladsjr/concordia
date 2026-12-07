import { criarApp } from "./app.js";
import { BaseDocumentos } from "./base.js";
import { lerConfig } from "./config.js";
import { criarServicosOpenAI } from "./ia.js";

const config = lerConfig();
const ia = config.openaiApiKey
  ? criarServicosOpenAI({
      apiKey: config.openaiApiKey,
      modeloTexto: config.modeloTexto,
      modeloOcr: config.modeloOcr,
      modeloEmbedding: config.modeloEmbedding
    })
  : undefined;

if (!ia) console.warn("Aviso: OPENAI_API_KEY não definida. O app abre, mas não responde nem indexa com OCR.");

const base = new BaseDocumentos({
  pastaDocumentos: config.pastaDocumentos,
  pastaDados: config.pastaDados,
  modeloEmbedding: config.modeloEmbedding,
  ia
});
void base.iniciar();

criarApp({ config, base, ia }).listen(config.porta, "0.0.0.0", () => {
  console.log(`Assistente do condomínio em http://localhost:${config.porta}`);
});
