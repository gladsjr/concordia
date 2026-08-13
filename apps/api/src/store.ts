import { randomUUID } from "node:crypto";
import type {
  Debater,
  DecisionResult,
  Deliberation,
  Message,
  Topic,
  User,
  Vote
} from "../../../packages/domain/src/index.js";
import { hashPayload } from "./services/hash.js";

const now = () => new Date().toISOString();

export class InMemoryStore {
  readonly users: User[] = [
    {
      id: "user-demo",
      displayName: "Voce",
      identityProvider: "local",
      createdAt: now(),
      status: "active"
    }
  ];

  readonly topics: Topic[] = [];
  readonly debaters: Debater[] = [];
  readonly messages: Message[] = [];
  readonly deliberations: Deliberation[] = [];
  readonly votes: Vote[] = [];
  readonly decisionResults: DecisionResult[] = [];

  createTopic(input: {
    title: string;
    description: string;
    deliberativeQuestion: string;
    decisionPolicy: Topic["decisionPolicy"];
    debaterCount: number;
    creatorUserId?: string;
  }): Topic {
    const timestamp = now();
    const topic: Topic = {
      id: randomUUID(),
      title: input.title,
      description: input.description,
      deliberativeQuestion: input.deliberativeQuestion,
      creatorUserId: input.creatorUserId ?? "user-demo",
      status: "draft",
      decisionPolicy: input.decisionPolicy,
      debaterCount: input.debaterCount,
      createdAt: timestamp,
      updatedAt: timestamp
    };

    this.topics.push(topic);
    return topic;
  }

  getTopic(topicId: string): Topic | undefined {
    return this.topics.find((topic) => topic.id === topicId);
  }

  updateTopic(topicId: string, patch: Partial<Topic>): Topic | undefined {
    const topic = this.getTopic(topicId);
    if (!topic) {
      return undefined;
    }

    Object.assign(topic, patch, { updatedAt: now() });
    return topic;
  }

  addDebater(input: Omit<Debater, "id" | "createdAt">): Debater {
    const debater: Debater = {
      ...input,
      id: randomUUID(),
      createdAt: now()
    };

    this.debaters.push(debater);
    return debater;
  }

  listDebaters(topicId: string): Debater[] {
    return this.debaters.filter((debater) => debater.topicId === topicId);
  }

  addMessage(input: Omit<Message, "id" | "contentHash" | "createdAt">): Message {
    const message: Message = {
      ...input,
      id: randomUUID(),
      contentHash: hashPayload(input.content),
      createdAt: now()
    };

    this.messages.push(message);
    return message;
  }

  listMessages(topicId: string): Message[] {
    return this.messages.filter((message) => message.topicId === topicId);
  }

  upsertDeliberation(topicId: string, patch: Partial<Omit<Deliberation, "topicId" | "updatedAt">>): Deliberation {
    const existing = this.deliberations.find((deliberation) => deliberation.topicId === topicId);
    if (existing) {
      Object.assign(existing, patch, { updatedAt: now() });
      return existing;
    }

    const deliberation: Deliberation = {
      topicId,
      roundNumber: 0,
      userPositionSummary: "",
      currentProposal: "",
      tensions: [],
      unresolvedIssues: [],
      negotiationOffers: [],
      converged: false,
      ...patch,
      updatedAt: now()
    };

    this.deliberations.push(deliberation);
    return deliberation;
  }

  getDeliberation(topicId: string): Deliberation | undefined {
    return this.deliberations.find((deliberation) => deliberation.topicId === topicId);
  }

  addVote(input: Omit<Vote, "id" | "voteHash" | "createdAt">): Vote {
    const vote: Vote = {
      ...input,
      id: randomUUID(),
      voteHash: hashPayload({ voterId: input.voterId, choice: input.choice }),
      createdAt: now()
    };

    this.votes.push(vote);
    return vote;
  }

  listVotes(topicId: string): Vote[] {
    return this.votes.filter((vote) => vote.topicId === topicId);
  }

  addDecisionResult(input: Omit<DecisionResult, "decidedAt">): DecisionResult {
    const result: DecisionResult = {
      ...input,
      decidedAt: now()
    };

    this.decisionResults.push(result);
    return result;
  }

  getDecisionResult(topicId: string): DecisionResult | undefined {
    return this.decisionResults.find((result) => result.topicId === topicId);
  }
}
