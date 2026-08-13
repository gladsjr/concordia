import type {
  Debater,
  DecisionResult,
  Deliberation,
  Message,
  Topic,
  Vote
} from "../../../../packages/domain/src/index.js";
import type { AgentRuntime } from "./agents.js";
import type { AuditLogService } from "./auditLog.js";
import type { InMemoryStore } from "../store.js";

export const MAX_ROUNDS = 6;

const CONCORDIA_AGENT_ID = "concordia-agent";
const CONCORDIA_AGENT_NAME = "Agente Concordia";

export class DeliberationError extends Error {
  constructor(
    readonly code: string,
    readonly status: number
  ) {
    super(code);
  }
}

export interface DeliberationStepResult {
  topic: Topic;
  deliberation: Deliberation;
  newMessages: Message[];
}

export interface VotingResult {
  topic: Topic;
  votes: Vote[];
  result: DecisionResult;
  newMessages: Message[];
}

export class DeliberationService {
  constructor(
    private readonly store: InMemoryStore,
    private readonly agents: AgentRuntime,
    private readonly auditLog: AuditLogService
  ) {}

  async start(topic: Topic): Promise<{ topic: Topic; debaters: Debater[]; newMessages: Message[]; deliberation: Deliberation }> {
    if (topic.status !== "draft") {
      throw new DeliberationError("topic_already_started", 409);
    }

    const roster = await this.agents.createDebaters(topic, topic.debaterCount);
    const newMessages: Message[] = [];

    const debaters = roster.debaters.map((draft) =>
      this.store.addDebater({
        topicId: topic.id,
        displayName: draft.displayName,
        perspective: draft.perspective,
        stance: draft.stance,
        motivation: draft.motivation,
        constraint: draft.constraint,
        concession: draft.concession,
        values: draft.values,
        cooperationStyle: draft.cooperationStyle
      })
    );

    debaters.forEach((debater, index) => {
      const opening = roster.debaters[index]?.openingStatement ?? debater.stance;
      newMessages.push(this.addPublicMessage(topic, "debater", debater.id, debater.displayName, opening, 0));
    });

    newMessages.push(
      this.addPublicMessage(topic, "concordia_agent", CONCORDIA_AGENT_ID, CONCORDIA_AGENT_NAME, roster.openingMessageToUser, 0)
    );

    const updatedTopic = this.store.updateTopic(topic.id, { status: "interviewing" })!;
    const deliberation = this.store.upsertDeliberation(topic.id, {});

    this.auditLog.record({
      topicId: topic.id,
      eventType: "debaters_created",
      actorType: "concordia_agent",
      actorId: CONCORDIA_AGENT_ID,
      payload: { debaterIds: debaters.map((debater) => debater.id), debaterCount: debaters.length },
      visibilityScope: "public_full"
    });

    return { topic: updatedTopic, debaters, newMessages, deliberation };
  }

  async handleUserMessage(topic: Topic, content: string): Promise<DeliberationStepResult> {
    if (topic.status !== "interviewing" && topic.status !== "debating") {
      throw new DeliberationError("topic_not_open_for_messages", 409);
    }

    const newMessages: Message[] = [];
    const userMessage = this.store.addMessage({
      topicId: topic.id,
      senderType: "user",
      senderId: topic.creatorUserId,
      senderName: this.userName(topic.creatorUserId),
      recipientType: "concordia_agent",
      recipientId: CONCORDIA_AGENT_ID,
      content,
      visibilityScope: "public_full"
    });
    newMessages.push(userMessage);
    this.auditMessage(topic.id, userMessage);

    if (topic.status === "interviewing") {
      const interview = await this.agents.interviewUser({
        topic,
        transcript: this.formatTranscript(topic.id),
        userMessage: content
      });

      newMessages.push(
        this.addPublicMessage(topic, "concordia_agent", CONCORDIA_AGENT_ID, CONCORDIA_AGENT_NAME, interview.replyToUser)
      );

      if (!interview.understoodPosition) {
        return {
          topic,
          deliberation: this.store.getDeliberation(topic.id)!,
          newMessages
        };
      }

      this.store.upsertDeliberation(topic.id, { userPositionSummary: interview.userPositionSummary });
      this.store.updateTopic(topic.id, { status: "debating" });
      this.auditLog.record({
        topicId: topic.id,
        eventType: "user_position_understood",
        actorType: "concordia_agent",
        actorId: CONCORDIA_AGENT_ID,
        payload: { userPositionSummary: interview.userPositionSummary },
        visibilityScope: "public_full"
      });
    }

    const roundResult = await this.runDebateRound(topic, content);
    newMessages.push(...roundResult.newMessages);

    return {
      topic: this.store.getTopic(topic.id)!,
      deliberation: roundResult.deliberation,
      newMessages
    };
  }

  private async runDebateRound(topic: Topic, latestUserMessage: string): Promise<DeliberationStepResult> {
    const deliberation = this.store.getDeliberation(topic.id)!;
    const roundNumber = deliberation.roundNumber + 1;
    const forceConvergence = roundNumber >= MAX_ROUNDS;
    const debaters = this.store.listDebaters(topic.id);
    const newMessages: Message[] = [];
    const debaterTurns = [];

    for (const debater of debaters) {
      const turn = await this.agents.debaterTurn({
        topic,
        debater,
        transcript: this.formatTranscript(topic.id),
        currentProposal: deliberation.currentProposal,
        userPositionSummary: deliberation.userPositionSummary,
        roundNumber
      });

      debaterTurns.push({ debaterName: debater.displayName, ...turn });
      newMessages.push(
        this.addPublicMessage(topic, "debater", debater.id, debater.displayName, turn.publicMessage, roundNumber)
      );
    }

    const mediation = await this.agents.mediateRound({
      topic,
      transcript: this.formatTranscript(topic.id),
      userPositionSummary: deliberation.userPositionSummary,
      latestUserMessage,
      debaterTurns,
      previousProposal: deliberation.currentProposal,
      roundNumber,
      forceConvergence
    });

    newMessages.push(
      this.addPublicMessage(topic, "concordia_agent", CONCORDIA_AGENT_ID, CONCORDIA_AGENT_NAME, mediation.publicMessage, roundNumber)
    );
    newMessages.push(
      this.addPublicMessage(topic, "concordia_agent", CONCORDIA_AGENT_ID, CONCORDIA_AGENT_NAME, mediation.messageToUser, roundNumber)
    );

    const updatedDeliberation = this.store.upsertDeliberation(topic.id, {
      roundNumber,
      currentProposal: mediation.compromiseProposal,
      tensions: mediation.tensions,
      unresolvedIssues: mediation.unresolvedIssues,
      negotiationOffers: mediation.negotiationOffers,
      converged: mediation.converged,
      convergenceReason: mediation.convergenceReason || undefined
    });

    this.auditLog.record({
      topicId: topic.id,
      eventType: "debate_round_completed",
      actorType: "concordia_agent",
      actorId: CONCORDIA_AGENT_ID,
      payload: {
        roundNumber,
        converged: mediation.converged,
        tensionCount: mediation.tensions.length,
        unresolvedIssueCount: mediation.unresolvedIssues.length
      },
      visibilityScope: "public_full"
    });

    if (mediation.converged) {
      this.store.updateTopic(topic.id, { status: "voting" });
      const ruleDescription = describeRule(topic);
      newMessages.push(
        this.addPublicMessage(
          topic,
          "concordia_agent",
          CONCORDIA_AGENT_ID,
          CONCORDIA_AGENT_NAME,
          [
            "Nao ha mais nada a evoluir nesta deliberacao. Declaro a fase de debate encerrada.",
            `Motivo: ${mediation.convergenceReason || "posicoes estabilizadas."}`,
            "",
            "Proposta final em votacao:",
            mediation.compromiseProposal,
            "",
            `Regra de aprovacao: ${ruleDescription}. Registre seu voto.`
          ].join("\n"),
          roundNumber
        )
      );

      this.auditLog.record({
        topicId: topic.id,
        eventType: "convergence_declared",
        actorType: "concordia_agent",
        actorId: CONCORDIA_AGENT_ID,
        payload: { roundNumber, convergenceReason: mediation.convergenceReason },
        visibilityScope: "public_full"
      });
    }

    return {
      topic: this.store.getTopic(topic.id)!,
      deliberation: updatedDeliberation,
      newMessages
    };
  }

  async castVoteAndDecide(topic: Topic, userChoice: "approve" | "reject"): Promise<VotingResult> {
    if (topic.status !== "voting") {
      throw new DeliberationError("topic_not_in_voting", 409);
    }

    const deliberation = this.store.getDeliberation(topic.id)!;
    const newMessages: Message[] = [];

    const userVote = this.store.addVote({
      topicId: topic.id,
      voterType: "user",
      voterId: topic.creatorUserId,
      voterName: this.userName(topic.creatorUserId),
      choice: userChoice
    });
    this.auditVote(topic.id, userVote);

    newMessages.push(
      this.addPublicMessage(
        topic,
        "user",
        topic.creatorUserId,
        this.userName(topic.creatorUserId),
        `Voto registrado: ${userChoice === "approve" ? "aprovo" : "rejeito"} a proposta final.`
      )
    );

    const votes: Vote[] = [userVote];
    for (const debater of this.store.listDebaters(topic.id)) {
      const draft = await this.agents.debaterVote({
        topic,
        debater,
        finalProposal: deliberation.currentProposal,
        transcript: this.formatTranscript(topic.id)
      });

      const vote = this.store.addVote({
        topicId: topic.id,
        voterType: "debater",
        voterId: debater.id,
        voterName: debater.displayName,
        choice: draft.choice,
        justification: draft.justification
      });
      votes.push(vote);
      this.auditVote(topic.id, vote);

      newMessages.push(
        this.addPublicMessage(
          topic,
          "debater",
          debater.id,
          debater.displayName,
          `Voto: ${draft.choice === "approve" ? "aprovo" : "rejeito"}. ${draft.justification}`
        )
      );
    }

    const approvals = votes.filter((vote) => vote.choice === "approve").length;
    const totalVotes = votes.length;
    const approved =
      topic.decisionPolicy === "simple_majority" ? approvals * 2 > totalVotes : approvals * 3 > totalVotes * 2;

    const result = this.store.addDecisionResult({
      topicId: topic.id,
      mechanism: topic.decisionPolicy,
      proposal: deliberation.currentProposal,
      totalVotes,
      approvals,
      rejections: totalVotes - approvals,
      approved,
      thresholdDescription: describeRule(topic)
    });

    const updatedTopic = this.store.updateTopic(topic.id, { status: "decided" })!;

    newMessages.push(
      this.addPublicMessage(
        topic,
        "concordia_agent",
        CONCORDIA_AGENT_ID,
        CONCORDIA_AGENT_NAME,
        [
          `Votacao encerrada: ${approvals} aprovacao(oes) e ${totalVotes - approvals} rejeicao(oes) em ${totalVotes} votos.`,
          `Regra aplicada: ${result.thresholdDescription}.`,
          approved ? "A proposta final foi APROVADA." : "A proposta final foi REJEITADA."
        ].join("\n")
      )
    );

    this.auditLog.record({
      topicId: topic.id,
      eventType: "decision_published",
      actorType: "system",
      actorId: "concordia-system",
      payload: { mechanism: result.mechanism, totalVotes, approvals, approved },
      visibilityScope: "public_full"
    });

    return { topic: updatedTopic, votes, result, newMessages };
  }

  private addPublicMessage(
    topic: Topic,
    senderType: Message["senderType"],
    senderId: string,
    senderName: string,
    content: string,
    roundNumber?: number
  ): Message {
    const message = this.store.addMessage({
      topicId: topic.id,
      senderType,
      senderId,
      senderName,
      recipientType: "all",
      recipientId: topic.id,
      content,
      visibilityScope: "public_full",
      roundNumber
    });

    this.auditMessage(topic.id, message);
    return message;
  }

  private auditMessage(topicId: string, message: Message): void {
    this.auditLog.record({
      topicId,
      eventType: "message_created",
      actorType: message.senderType,
      actorId: message.senderId,
      payload: { messageId: message.id, contentHash: message.contentHash, roundNumber: message.roundNumber },
      visibilityScope: "public_full"
    });
  }

  private auditVote(topicId: string, vote: Vote): void {
    this.auditLog.record({
      topicId,
      eventType: "vote_recorded",
      actorType: vote.voterType === "user" ? "user" : "debater",
      actorId: vote.voterId,
      payload: { voteId: vote.id, voteHash: vote.voteHash },
      visibilityScope: "cryptographic_commitment_only"
    });
  }

  private formatTranscript(topicId: string): string {
    return this.store
      .listMessages(topicId)
      .map((message) => `[rodada ${message.roundNumber ?? 0}] ${message.senderName}: ${message.content}`)
      .join("\n\n");
  }

  private userName(userId: string): string {
    return this.store.users.find((user) => user.id === userId)?.displayName ?? "Participante";
  }
}

function describeRule(topic: Topic): string {
  return topic.decisionPolicy === "simple_majority"
    ? "maioria simples (mais de 50% dos votos)"
    : "maioria qualificada (mais de 2/3 dos votos)";
}
