import { mkdtemp, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";
import { criarApp } from "./app.js";
import { BaseDocumentos } from "./base.js";
import { lerConfig, type Config } from "./config.js";
import { Buscador, construirIndice, dividirEmTrechos } from "./documentos/indice.js";
import { IAFalsa } from "./teste/iaFalsa.js";

const REGIMENTO = `REGULAMENTO INTERNO

1.4 Todos deverão respeitar o horário de silêncio, das 22:00 às 07:00 horas;

4.2 O salão de festas deve ser reservado com antecedência mínima de 7 dias junto à administração.

5.1 É proibido manter animais de grande porte nas áreas comuns.`;

const COMUNICADO = `COMUNICADO

Está aberto o período de inscrição de chapas para a eleição do síndico de 2027. As inscrições vão até 15 de dezembro.`;

async function prepararPastas() {
  const raiz = await mkdtemp(path.join(os.tmpdir(), "condominio-"));
  const documentos = path.join(raiz, "documentos");
  const dados = path.join(raiz, "data");
  const { mkdir } = await import("node:fs/promises");
  await mkdir(documentos);
  await writeFile(path.join(documentos, "Regimento Interno.md"), REGIMENTO);
  await writeFile(path.join(documentos, "Comunicado eleição 2027.txt"), COMUNICADO);
  await writeFile(path.join(documentos, "LEIA-ME.md"), "ignorar");
  return { documentos, dados };
}

function configTeste(pastas: { documentos: string; dados: string }, extra: Partial<Config> = {}): Config {
  return { ...lerConfig(), pastaDocumentos: pastas.documentos, pastaDados: pastas.dados, codigoAcesso: undefined, ...extra };
}

describe("índice e busca", () => {
  it("divide páginas longas em trechos com página de origem", () => {
    const texto = Array.from({ length: 40 }, (_, i) => `${i + 1}. Parágrafo de regra número ${i + 1} com algum conteúdo relevante.`).join("\n\n");
    const trechos = dividirEmTrechos({ arquivo: "a.pdf", titulo: "a", hash: "abc".repeat(10), paginas: [{ numero: 3, texto, ocr: false }] });
    expect(trechos.length).toBeGreaterThan(1);
    expect(trechos.every((t) => t.pagina === 3 && t.texto.length <= 1700)).toBe(true);
  });

  it("encontra o trecho certo e ignora o LEIA-ME", async () => {
    const pastas = await prepararPastas();
    const ia = new IAFalsa();
    const indice = await construirIndice({ pastaDocumentos: pastas.documentos, pastaDados: pastas.dados, ia, modeloEmbedding: "falso", log: () => {} });
    expect(indice.documentos.map((d) => d.arquivo)).toEqual(["Comunicado eleição 2027.txt", "Regimento Interno.md"]);

    const buscador = new Buscador(indice, ia);
    const [primeiro] = await buscador.buscar("horario de silencio");
    expect(primeiro.texto).toContain("22:00");
    const [eleicao] = await buscador.buscar("inscrição de chapa");
    expect(eleicao.titulo).toBe("Comunicado eleição 2027");
  });
});

describe("cache de extração", () => {
  it("refaz o OCR de páginas que ficaram pendentes por falta de chave", async () => {
    const { mkdtemp, mkdir, readFile, copyFile } = await import("node:fs/promises");
    const { listarDocumentos, extrairDocumento } = await import("./documentos/extrair.js");
    const raiz = await mkdtemp(path.join(os.tmpdir(), "condominio-cache-"));
    const pasta = path.join(raiz, "documentos");
    await mkdir(pasta);
    await copyFile(new URL("./teste/digitalizado.pdf", import.meta.url), path.join(pasta, "digitalizado.pdf"));
    const [doc] = await listarDocumentos(pasta);
    const cache = path.join(raiz, "cache");

    const semIa = await extrairDocumento(doc, undefined, cache, () => {});
    expect(semIa.paginasSemOcr).toBe(1);
    expect(semIa.paginas).toHaveLength(0);

    const comIa = await extrairDocumento(doc, new IAFalsa(), cache, () => {});
    expect(comIa.paginasSemOcr).toBe(0);
    expect(comIa.paginas[0]).toMatchObject({ numero: 1, ocr: true });
    expect(JSON.parse(await readFile(path.join(cache, `${doc.hash}.json`), "utf8")).paginasSemOcr).toBe(0);
  });
});

describe("API", () => {
  let ia: IAFalsa;
  let base: BaseDocumentos;
  let pastas: { documentos: string; dados: string };

  beforeEach(async () => {
    pastas = await prepararPastas();
    ia = new IAFalsa();
    base = new BaseDocumentos({ pastaDocumentos: pastas.documentos, pastaDados: pastas.dados, modeloEmbedding: "falso", ia, log: () => {} });
    await base.iniciar();
  });

  it("informa o estado da base", async () => {
    const app = criarApp({ config: configTeste(pastas), base, ia });
    const resposta = await request(app).get("/api/estado").expect(200);
    expect(resposta.body.base.situacao).toBe("pronta");
    expect(resposta.body.documentos).toHaveLength(2);
  });

  it("responde no chat usando a ferramenta de busca e devolve as fontes", async () => {
    ia.roteiro = [
      { id: "r1", texto: "", chamadas: [{ callId: "c1", nome: "buscar_documentos", argumentos: JSON.stringify({ consulta: "salão de festas reserva" }) }] },
      { id: "r2", texto: "Reserve com 7 dias de antecedência, segundo o Regimento Interno.", chamadas: [] }
    ];
    const app = criarApp({ config: configTeste(pastas), base, ia });
    const resposta = await request(app)
      .post("/api/chat")
      .send({ mensagens: [{ papel: "usuario", texto: "Como reservo o salão?" }] })
      .expect(200);

    expect(resposta.body.resposta).toContain("7 dias");
    expect(resposta.body.fontes[0]).toMatchObject({ arquivo: "Regimento Interno.md", pagina: 1 });
    const segunda = ia.chamadasResponder[1];
    expect(segunda.respostaAnteriorId).toBe("r1");
    const saida = segunda.entrada[0] as { type: string; call_id: string; output: string };
    expect(saida).toMatchObject({ type: "function_call_output", call_id: "c1" });
    expect(saida.output).toContain("antecedência mínima de 7 dias");
  });

  it("cria sessão de voz com a ferramenta de busca e as instruções", async () => {
    const app = criarApp({ config: configTeste(pastas), base, ia });
    const resposta = await request(app).post("/api/voz/sessao").send({}).expect(200);
    expect(resposta.body.token).toBe("ek_teste");
    const sessao = ia.sessoesVoz[0] as { type: string; tools: Array<{ name: string }>; instructions: string };
    expect(sessao.type).toBe("realtime");
    expect(sessao.tools[0].name).toBe("buscar_documentos");
    expect(sessao.instructions).toContain("Regimento Interno");
  });

  it("executa a busca pedida pela voz", async () => {
    const app = criarApp({ config: configTeste(pastas), base, ia });
    const resposta = await request(app).post("/api/buscar").send({ consulta: "animais" }).expect(200);
    expect(JSON.parse(resposta.body.saida).resultados[0].trecho).toContain("animais");
  });

  it("exige o código de acesso quando configurado", async () => {
    const app = criarApp({ config: configTeste(pastas, { codigoAcesso: "piazza" }), base, ia });
    await request(app).post("/api/buscar").send({ consulta: "animais" }).expect(401);
    await request(app).post("/api/buscar").set("x-codigo-acesso", "piazza").send({ consulta: "animais" }).expect(200);
    await request(app).get("/documentos/Regimento%20Interno.md").expect(401);
    await request(app).get("/documentos/Regimento%20Interno.md?codigo=piazza").expect(200);
  });

  it("não deixa X-Forwarded-For forjado burlar o limite por IP", async () => {
    const app = criarApp({ config: configTeste(pastas, { limiteChatPorHora: 1 }), base, ia });
    // limite de busca = 4x o do chat
    for (let i = 0; i < 4; i++) {
      await request(app).post("/api/buscar").set("x-forwarded-for", `10.0.0.${i}, 1.2.3.4`).send({ consulta: "animais" }).expect(200);
    }
    await request(app).post("/api/buscar").set("x-forwarded-for", "10.0.0.99, 1.2.3.4").send({ consulta: "animais" }).expect(429);
  });

  it("não serve arquivos fora da lista de documentos", async () => {
    const app = criarApp({ config: configTeste(pastas), base, ia });
    await request(app).get("/documentos/..%2F..%2Fetc%2Fpasswd").expect(404);
    await request(app).get("/documentos/LEIA-ME.md").expect(404);
  });

  it("recusa chat sem chave da OpenAI", async () => {
    const app = criarApp({ config: configTeste(pastas), base, ia: undefined });
    await request(app).post("/api/chat").send({ mensagens: [{ papel: "usuario", texto: "oi" }] }).expect(503);
  });
});
