import express, { type NextFunction, type Request, type Response } from "express";
import { timingSafeEqual } from "node:crypto";
import path from "node:path";
import { z } from "zod";
import { conversarPorTexto, formatarResultados, sessaoVoz } from "./agente.js";
import type { BaseDocumentos } from "./base.js";
import type { Config } from "./config.js";
import type { ServicosIA } from "./ia.js";

const esquemaChat = z.object({
  mensagens: z
    .array(z.object({ papel: z.enum(["usuario", "assistente"]), texto: z.string().trim().min(1).max(4000) }))
    .min(1)
    .max(30)
});

const esquemaBusca = z.object({ consulta: z.string().trim().min(1).max(500) });

export function criarApp(opcoes: { config: Config; base: BaseDocumentos; ia: ServicosIA | undefined }) {
  const { config, base, ia } = opcoes;
  const app = express();
  // Confia só no proxy imediato (o do Replit), para que X-Forwarded-For forjado não burle o limite por IP.
  app.set("trust proxy", config.proxiesConfiaveis);
  app.disable("x-powered-by");
  app.use(express.json({ limit: "200kb" }));

  const exigirCodigo = (req: Request, res: Response, next: NextFunction) => {
    if (!config.codigoAcesso) return next();
    const informado = req.get("x-codigo-acesso") ?? (typeof req.query.codigo === "string" ? req.query.codigo : "");
    if (codigoConfere(informado, config.codigoAcesso)) return next();
    res.status(401).json({ erro: "Código de acesso inválido." });
  };

  const exigirIA = (_req: Request, res: Response, next: NextFunction) => {
    if (ia) return next();
    res.status(503).json({ erro: "OPENAI_API_KEY não configurada no servidor." });
  };

  const exigirBase = (_req: Request, res: Response, next: NextFunction) => {
    if (base.estado.situacao === "pronta") return next();
    const mensagem =
      base.estado.situacao === "indexando"
        ? "Os documentos ainda estão sendo indexados. Tente de novo em alguns minutos."
        : `A base de documentos não pôde ser carregada: ${base.estado.mensagem}`;
    res.status(503).json({ erro: mensagem });
  };

  app.get("/api/estado", (_req, res) => {
    res.json({
      nome: config.nomeCondominio,
      base: base.estado,
      documentos: base.documentos.map((d) => ({ arquivo: d.arquivo, titulo: d.titulo, paginas: d.paginas })),
      trechos: base.totalTrechos,
      iaConfigurada: Boolean(ia),
      exigeCodigo: Boolean(config.codigoAcesso)
    });
  });

  app.post("/api/acesso", exigirCodigo, (_req, res) => {
    res.json({ ok: true });
  });

  app.post("/api/chat", exigirCodigo, limitador(config.limiteChatPorHora), exigirIA, exigirBase, async (req, res) => {
    const corpo = esquemaChat.safeParse(req.body);
    if (!corpo.success) return res.status(400).json({ erro: "Mensagem inválida." });
    const historico = corpo.data.mensagens.slice(-12);
    if (historico[historico.length - 1].papel !== "usuario") return res.status(400).json({ erro: "A última mensagem deve ser do morador." });
    try {
      const resultado = await conversarPorTexto({
        ia: ia!,
        config,
        documentos: base.documentos,
        buscar: (consulta) => base.buscar(consulta),
        historico
      });
      res.json({ resposta: resultado.resposta, fontes: resultado.fontes });
    } catch (erro) {
      console.error("Erro no chat:", erro);
      res.status(502).json({ erro: "Não consegui responder agora. Tente novamente em instantes." });
    }
  });

  app.post("/api/buscar", exigirCodigo, limitador(config.limiteChatPorHora * 4), exigirBase, async (req, res) => {
    const corpo = esquemaBusca.safeParse(req.body);
    if (!corpo.success) return res.status(400).json({ erro: "Consulta inválida." });
    try {
      const resultados = await base.buscar(corpo.data.consulta);
      res.json({
        saida: formatarResultados(resultados),
        fontes: resultados.slice(0, 4).map((r) => ({ arquivo: r.arquivo, titulo: r.titulo, pagina: r.pagina }))
      });
    } catch (erro) {
      console.error("Erro na busca:", erro);
      res.status(502).json({ erro: "Falha na busca." });
    }
  });

  app.post("/api/voz/sessao", exigirCodigo, limitador(config.limiteVozPorHora), exigirIA, exigirBase, async (_req, res) => {
    try {
      const sessao = await ia!.criarSessaoVoz(sessaoVoz(config, base.documentos));
      res.json({ token: sessao.valor, expiraEm: sessao.expiraEm, modelo: config.modeloVoz });
    } catch (erro) {
      console.error("Erro ao criar sessão de voz:", erro);
      res.status(502).json({ erro: "Não consegui iniciar a conversa por voz." });
    }
  });

  // Documentos originais, para o morador conferir a fonte.
  app.get("/documentos/:arquivo", exigirCodigo, (req, res) => {
    const arquivo = String(req.params.arquivo);
    if (!base.documentos.some((d) => d.arquivo === arquivo)) return res.status(404).send("Documento não encontrado.");
    res.sendFile(path.join(config.pastaDocumentos, arquivo), { headers: { "Cache-Control": "private, max-age=3600" } });
  });

  app.use(express.static(config.pastaPublica, { extensions: ["html"] }));

  return app;
}

function codigoConfere(informado: string, esperado: string): boolean {
  const a = Buffer.from(informado);
  const b = Buffer.from(esperado);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Limite simples por IP e por hora, em memória: protege a chave da OpenAI enquanto não há login. */
function limitador(maximoPorHora: number) {
  const janelas = new Map<string, { inicio: number; contagem: number }>();
  return (req: Request, res: Response, next: NextFunction) => {
    const agora = Date.now();
    const chave = req.ip ?? "desconhecido";
    const janela = janelas.get(chave);
    if (!janela || agora - janela.inicio > 3_600_000) {
      janelas.set(chave, { inicio: agora, contagem: 1 });
      if (janelas.size > 5000) {
        for (const [k, v] of janelas) if (agora - v.inicio > 3_600_000) janelas.delete(k);
      }
      return next();
    }
    if (janela.contagem >= maximoPorHora) {
      return res.status(429).json({ erro: "Muitas perguntas em pouco tempo. Tente de novo mais tarde." });
    }
    janela.contagem++;
    next();
  };
}
