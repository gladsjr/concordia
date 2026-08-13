import { z } from "zod";
import type { Debater, Topic } from "../../../../packages/domain/src/index.js";
import type { LLMProviders } from "./llm/factory.js";
import type { LLMProvider } from "./llm/types.js";

const cooperationStyles = ["pragmatic", "principled", "adversarial", "bridge_builder"] as const;

const debaterRosterSchema = z.object({
  debaters: z.array(
    z.object({
      displayName: z.string(),
      perspective: z.string(),
      stance: z.string(),
      motivation: z.string(),
      constraint: z.string(),
      concession: z.string(),
      values: z.array(z.string()),
      cooperationStyle: z.enum(cooperationStyles),
      openingStatement: z.string()
    })
  ),
  openingMessageToUser: z.string()
});

export type DebaterRosterDraft = z.infer<typeof debaterRosterSchema>;

const interviewTurnSchema = z.object({
  replyToUser: z.string(),
  understoodPosition: z.boolean(),
  userPositionSummary: z.string()
});

export type InterviewTurnDraft = z.infer<typeof interviewTurnSchema>;

const debaterTurnSchema = z.object({
  publicMessage: z.string(),
  acceptance: z.enum(["accept", "reject", "conditional"]),
  conditions: z.array(z.string()),
  concessionsOffered: z.array(z.string()),
  concerns: z.array(z.string())
});

export type DebaterTurnDraft = z.infer<typeof debaterTurnSchema>;

const mediatorRoundSchema = z.object({
  publicMessage: z.string(),
  messageToUser: z.string(),
  negotiationOffers: z.array(z.string()),
  compromiseProposal: z.string(),
  tensions: z.array(z.string()),
  unresolvedIssues: z.array(z.string()),
  converged: z.boolean(),
  convergenceReason: z.string()
});

export type MediatorRoundDraft = z.infer<typeof mediatorRoundSchema>;

const debaterVoteSchema = z.object({
  choice: z.enum(["approve", "reject"]),
  justification: z.string()
});

export type DebaterVoteDraft = z.infer<typeof debaterVoteSchema>;

const debaterRosterJsonSchema = {
  type: "object",
  additionalProperties: false,
  properties: {
    debaters: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          displayName: { type: "string" },
          perspective: { type: "string" },
          stance: { type: "string" },
          motivation: { type: "string" },
          constraint: { type: "string" },
          concession: { type: "string" },
          values: { type: "array", items: { type: "string" } },
          cooperationStyle: { type: "string", enum: [...cooperationStyles] },
          openingStatement: { type: "string" }
        },
        required: [
          "displayName",
          "perspective",
          "stance",
          "motivation",
          "constraint",
          "concession",
          "values",
          "cooperationStyle",
          "openingStatement"
        ]
      }
    },
    openingMessageToUser: { type: "string" }
  },
  required: ["debaters", "openingMessageToUser"]
};

const interviewTurnJsonSchema = {
  type: "object",
  additionalProperties: false,
  properties: {
    replyToUser: { type: "string" },
    understoodPosition: { type: "boolean" },
    userPositionSummary: { type: "string" }
  },
  required: ["replyToUser", "understoodPosition", "userPositionSummary"]
};

const debaterTurnJsonSchema = {
  type: "object",
  additionalProperties: false,
  properties: {
    publicMessage: { type: "string" },
    acceptance: { type: "string", enum: ["accept", "reject", "conditional"] },
    conditions: { type: "array", items: { type: "string" } },
    concessionsOffered: { type: "array", items: { type: "string" } },
    concerns: { type: "array", items: { type: "string" } }
  },
  required: ["publicMessage", "acceptance", "conditions", "concessionsOffered", "concerns"]
};

const mediatorRoundJsonSchema = {
  type: "object",
  additionalProperties: false,
  properties: {
    publicMessage: { type: "string" },
    messageToUser: { type: "string" },
    negotiationOffers: { type: "array", items: { type: "string" } },
    compromiseProposal: { type: "string" },
    tensions: { type: "array", items: { type: "string" } },
    unresolvedIssues: { type: "array", items: { type: "string" } },
    converged: { type: "boolean" },
    convergenceReason: { type: "string" }
  },
  required: [
    "publicMessage",
    "messageToUser",
    "negotiationOffers",
    "compromiseProposal",
    "tensions",
    "unresolvedIssues",
    "converged",
    "convergenceReason"
  ]
};

const debaterVoteJsonSchema = {
  type: "object",
  additionalProperties: false,
  properties: {
    choice: { type: "string", enum: ["approve", "reject"] },
    justification: { type: "string" }
  },
  required: ["choice", "justification"]
};

function describeTopic(topic: Topic): string {
  return [
    `Titulo: ${topic.title}`,
    `Descricao: ${topic.description}`,
    `Pergunta deliberativa: ${topic.deliberativeQuestion}`,
    `Regra de aprovacao: ${topic.decisionPolicy === "simple_majority" ? "maioria simples (mais de 50% dos votos)" : "maioria qualificada (mais de 2/3 dos votos)"}`
  ].join("\n");
}

function describeDebater(debater: Debater): string {
  return JSON.stringify(
    {
      displayName: debater.displayName,
      perspective: debater.perspective,
      stance: debater.stance,
      motivation: debater.motivation,
      constraint: debater.constraint,
      concession: debater.concession,
      values: debater.values,
      cooperationStyle: debater.cooperationStyle
    },
    null,
    2
  );
}

export class AgentRuntime {
  private readonly concordiaProvider: LLMProvider;
  private readonly debaterProvider: LLMProvider;

  constructor(providers: LLMProvider | LLMProviders) {
    if ("generateJson" in providers) {
      this.concordiaProvider = providers;
      this.debaterProvider = providers;
      return;
    }

    this.concordiaProvider = providers.concordia;
    this.debaterProvider = providers.debater;
  }

  async createDebaters(topic: Topic, debaterCount: number): Promise<DebaterRosterDraft> {
    const result = await this.concordiaProvider.generateJson({
      schemaName: "debater_roster",
      jsonSchema: debaterRosterJsonSchema,
      reasoningEffort: "medium",
      verbosity: "medium",
      instructions: [
        "Voce e o agente Concordia, mediador de uma deliberacao publica assistida por IA.",
        "Crie debatedores simulados com perspectivas genuinamente distintas e realistas sobre a pauta.",
        "Cada debatedor precisa de posicao clara, motivacao, um limite inegociavel e uma concessao possivel.",
        "Inclua pelo menos um debatedor que tenda a discordar dos demais.",
        "openingStatement e a primeira fala publica do debatedor apresentando sua posicao, em primeira pessoa, em portugues do Brasil.",
        "openingMessageToUser e sua primeira mensagem ao participante humano: apresente-se como agente Concordia, explique que os debatedores ja registraram posicoes iniciais e faca perguntas para entender a opiniao dele sobre a pauta.",
        "Nao use nomes de pessoas reais. Nao invente fatos externos a pauta. Escreva tudo em portugues do Brasil."
      ].join(" "),
      input: [`Quantidade de debatedores: ${debaterCount}`, describeTopic(topic)].join("\n")
    });

    const parsed = debaterRosterSchema.parse(result);
    return {
      ...parsed,
      debaters: parsed.debaters.slice(0, debaterCount)
    };
  }

  async interviewUser(input: {
    topic: Topic;
    transcript: string;
    userMessage: string;
  }): Promise<InterviewTurnDraft> {
    const result = await this.concordiaProvider.generateJson({
      schemaName: "interview_turn",
      jsonSchema: interviewTurnJsonSchema,
      reasoningEffort: "low",
      verbosity: "medium",
      instructions: [
        "Voce e o agente Concordia entrevistando o participante humano para entender a opiniao dele sobre a pauta.",
        "Todo o dialogo e publico e visivel aos demais participantes.",
        "Se a posicao, as motivacoes e os limites do participante ja estiverem claros, marque understoodPosition como true, resuma a posicao em userPositionSummary e avise em replyToUser que voce vai levar essa posicao ao debate com os demais.",
        "Se ainda faltar clareza, marque understoodPosition como false e faca em replyToUser no maximo duas perguntas objetivas para fechar as lacunas.",
        "Nao decida pelo participante nem distorca a posicao dele. Escreva em portugues do Brasil."
      ].join(" "),
      input: [
        describeTopic(input.topic),
        "",
        "Transcript publico ate agora:",
        input.transcript || "Sem mensagens anteriores.",
        "",
        "Ultima mensagem do participante humano:",
        input.userMessage
      ].join("\n")
    });

    return interviewTurnSchema.parse(result);
  }

  async debaterTurn(input: {
    topic: Topic;
    debater: Debater;
    transcript: string;
    currentProposal: string;
    userPositionSummary: string;
    roundNumber: number;
  }): Promise<DebaterTurnDraft> {
    const result = await this.debaterProvider.generateJson({
      schemaName: "debater_turn",
      jsonSchema: debaterTurnJsonSchema,
      reasoningEffort: "low",
      verbosity: "medium",
      instructions: [
        "Voce e um debatedor simulado em uma deliberacao publica mediada pelo agente Concordia.",
        "Fale em primeira pessoa, de forma coerente com seus valores, limite e estilo de cooperacao, sem virar caricatura.",
        "Reaja ao que foi dito no transcript, inclusive a posicao do participante humano e a proposta atual.",
        "Se aceitar condicionalmente, explicite condicoes concretas e concessoes reais.",
        "Nao invente fatos externos a pauta. Escreva em portugues do Brasil."
      ].join(" "),
      input: [
        `Rodada: ${input.roundNumber}`,
        describeTopic(input.topic),
        "",
        "Sua ficha de debatedor:",
        describeDebater(input.debater),
        "",
        "Posicao do participante humano (resumo do agente Concordia):",
        input.userPositionSummary || "Ainda nao resumida.",
        "",
        "Proposta atual em negociacao:",
        input.currentProposal || "Ainda nao ha proposta consolidada.",
        "",
        "Transcript publico ate agora:",
        input.transcript || "Sem mensagens anteriores."
      ].join("\n")
    });

    return debaterTurnSchema.parse(result);
  }

  async mediateRound(input: {
    topic: Topic;
    transcript: string;
    userPositionSummary: string;
    latestUserMessage: string;
    debaterTurns: Array<{ debaterName: string } & DebaterTurnDraft>;
    previousProposal: string;
    roundNumber: number;
    forceConvergence: boolean;
  }): Promise<MediatorRoundDraft> {
    const result = await this.concordiaProvider.generateJson({
      schemaName: "mediator_round",
      jsonSchema: mediatorRoundJsonSchema,
      reasoningEffort: "medium",
      verbosity: "medium",
      instructions: [
        "Voce e o agente Concordia, mediador imparcial de uma deliberacao publica.",
        "Sua missao e construir consenso entre o participante humano e os debatedores simulados, usando argumentos e oferecendo possibilidades de negociacao concretas.",
        "publicMessage e sua sintese publica da rodada: o que convergiu, o que segue em tensao e como a proposta evoluiu.",
        "messageToUser e dirigida ao participante humano: apresente os melhores argumentos dos que discordam dele, as concessoes disponiveis e pergunte o que ele aceitaria ceder.",
        "negotiationOffers lista trocas concretas ainda em aberto no formato 'se X ceder A, Y aceita B'.",
        "compromiseProposal e a proposta de consenso atualizada, concreta e votavel, respeitando os limites inegociaveis revelados.",
        "Marque converged como true somente quando novas rodadas nao tiverem mais o que evoluir: as posicoes estao estaveis, as concessoes possiveis ja estao na proposta e os pontos restantes sao irredutiveis.",
        "Ao declarar converged, explique em convergenceReason por que nao ha mais nada a evoluir e avise em messageToUser que a deliberacao vai para votacao.",
        "Se a instrucao de encerramento forcado estiver ativa, declare converged nesta rodada consolidando a melhor proposta possivel.",
        "Nao invente fatos externos a pauta. Escreva em portugues do Brasil."
      ].join(" "),
      input: [
        `Rodada: ${input.roundNumber}`,
        `Encerramento forcado: ${input.forceConvergence ? "sim, esta e a ultima rodada possivel" : "nao"}`,
        describeTopic(input.topic),
        "",
        "Posicao do participante humano (resumo):",
        input.userPositionSummary || "Ainda nao resumida.",
        "",
        "Ultima mensagem do participante humano:",
        input.latestUserMessage || "Sem mensagem nesta rodada.",
        "",
        "Proposta anterior:",
        input.previousProposal || "Ainda nao ha proposta consolidada.",
        "",
        "Turnos dos debatedores nesta rodada:",
        JSON.stringify(input.debaterTurns, null, 2),
        "",
        "Transcript publico acumulado:",
        input.transcript || "Sem mensagens anteriores."
      ].join("\n")
    });

    return mediatorRoundSchema.parse(result);
  }

  async debaterVote(input: {
    topic: Topic;
    debater: Debater;
    finalProposal: string;
    transcript: string;
  }): Promise<DebaterVoteDraft> {
    const result = await this.debaterProvider.generateJson({
      schemaName: "debater_vote",
      jsonSchema: debaterVoteJsonSchema,
      reasoningEffort: "low",
      verbosity: "low",
      instructions: [
        "Voce e um debatedor simulado votando na proposta final de uma deliberacao publica.",
        "Vote approve se a proposta respeita seu limite inegociavel e atende razoavelmente seus valores; caso contrario vote reject.",
        "Justifique o voto em uma ou duas frases publicas, em primeira pessoa, em portugues do Brasil."
      ].join(" "),
      input: [
        describeTopic(input.topic),
        "",
        "Sua ficha de debatedor:",
        describeDebater(input.debater),
        "",
        "Proposta final em votacao:",
        input.finalProposal,
        "",
        "Transcript publico da deliberacao:",
        input.transcript
      ].join("\n")
    });

    return debaterVoteSchema.parse(result);
  }
}
