export const topicStatuses = [
  "draft",
  "interviewing",
  "debating",
  "voting",
  "decided"
] as const;

export type TopicStatus = (typeof topicStatuses)[number];

export const visibilityScopes = [
  "public_full",
  "public_summary",
  "cryptographic_commitment_only"
] as const;

export type VisibilityScope = (typeof visibilityScopes)[number];

export const decisionMechanisms = ["simple_majority", "qualified_majority"] as const;

export type DecisionMechanism = (typeof decisionMechanisms)[number];

export type ActorType = "user" | "concordia_agent" | "debater" | "system";

export interface User {
  id: string;
  displayName: string;
  identityProvider: "local" | "external";
  createdAt: string;
  status: "active" | "inactive";
}

export interface Topic {
  id: string;
  title: string;
  description: string;
  deliberativeQuestion: string;
  creatorUserId: string;
  status: TopicStatus;
  decisionPolicy: DecisionMechanism;
  debaterCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface Debater {
  id: string;
  topicId: string;
  displayName: string;
  perspective: string;
  stance: string;
  motivation: string;
  constraint: string;
  concession: string;
  values: string[];
  cooperationStyle: "pragmatic" | "principled" | "adversarial" | "bridge_builder";
  createdAt: string;
}

export interface Message {
  id: string;
  topicId: string;
  senderType: ActorType;
  senderId: string;
  senderName: string;
  recipientType: ActorType | "all";
  recipientId: string;
  content: string;
  contentHash: string;
  visibilityScope: VisibilityScope;
  roundNumber?: number;
  createdAt: string;
}

export interface Deliberation {
  topicId: string;
  roundNumber: number;
  userPositionSummary: string;
  currentProposal: string;
  tensions: string[];
  unresolvedIssues: string[];
  negotiationOffers: string[];
  converged: boolean;
  convergenceReason?: string;
  updatedAt: string;
}

export interface Vote {
  id: string;
  topicId: string;
  voterType: "user" | "debater";
  voterId: string;
  voterName: string;
  choice: "approve" | "reject";
  justification?: string;
  voteHash: string;
  createdAt: string;
}

export interface DecisionResult {
  topicId: string;
  mechanism: DecisionMechanism;
  proposal: string;
  totalVotes: number;
  approvals: number;
  rejections: number;
  approved: boolean;
  thresholdDescription: string;
  decidedAt: string;
}

export interface AuditEvent {
  id: string;
  topicId?: string;
  eventType: string;
  actorType: ActorType;
  actorId: string;
  payloadHash: string;
  payloadRedacted: Record<string, unknown>;
  visibilityScope: VisibilityScope;
  previousEventHash?: string;
  eventHash: string;
  anchorId?: string;
  createdAt: string;
}
