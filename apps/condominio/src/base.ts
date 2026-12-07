import { assinaturaDocumentos, Buscador, carregarIndice, construirIndice } from "./documentos/indice.js";
import { listarDocumentos } from "./documentos/extrair.js";
import type { ServicosIA } from "./ia.js";

export type EstadoBase =
  | { situacao: "indexando"; desde: string }
  | { situacao: "pronta"; geradaEm: string }
  | { situacao: "erro"; mensagem: string };

/** Mantém o índice em memória e o reconstrói quando os documentos mudam. */
export class BaseDocumentos {
  private buscador: Buscador | undefined;
  private estadoAtual: EstadoBase = { situacao: "indexando", desde: new Date().toISOString() };
  private emAndamento: Promise<void> | undefined;

  constructor(
    private readonly opcoes: {
      pastaDocumentos: string;
      pastaDados: string;
      modeloEmbedding: string;
      ia: ServicosIA | undefined;
      log?: (mensagem: string) => void;
    }
  ) {}

  get estado(): EstadoBase {
    return this.estadoAtual;
  }

  get documentos() {
    return this.buscador?.documentos ?? [];
  }

  get totalTrechos() {
    return this.buscador?.totalTrechos ?? 0;
  }

  /** Carrega o índice salvo; se estiver desatualizado, reindexa em segundo plano. */
  iniciar(): Promise<void> {
    this.emAndamento ??= this.preparar().finally(() => (this.emAndamento = undefined));
    return this.emAndamento;
  }

  private async preparar(): Promise<void> {
    const log = this.opcoes.log ?? console.log;
    try {
      const arquivos = await listarDocumentos(this.opcoes.pastaDocumentos);
      const modelo = this.opcoes.ia ? this.opcoes.modeloEmbedding : null;
      const assinatura = assinaturaDocumentos(arquivos, modelo);
      const salvo = await carregarIndice(this.opcoes.pastaDados);

      if (salvo) {
        this.buscador = new Buscador(salvo, this.opcoes.ia);
        this.estadoAtual = { situacao: "pronta", geradaEm: salvo.geradoEm };
        if (salvo.assinatura === assinatura) {
          log(`Índice carregado: ${salvo.documentos.length} documento(s), ${salvo.trechos.length} trecho(s).`);
          return;
        }
        log("Os documentos mudaram desde a última indexação. Reindexando; o índice anterior segue em uso até terminar.");
      } else {
        this.estadoAtual = { situacao: "indexando", desde: new Date().toISOString() };
      }

      const novo = await construirIndice({ ...this.opcoes, log });
      this.buscador = new Buscador(novo, this.opcoes.ia);
      this.estadoAtual = { situacao: "pronta", geradaEm: novo.geradoEm };
    } catch (erro) {
      const mensagem = erro instanceof Error ? erro.message : String(erro);
      log(`Falha ao indexar documentos: ${mensagem}`);
      if (!this.buscador) this.estadoAtual = { situacao: "erro", mensagem };
    }
  }

  async buscar(consulta: string, limite?: number) {
    if (!this.buscador) return [];
    return this.buscador.buscar(consulta, limite);
  }
}
