import type {
  AuditEvent,
  Debater,
  DecisionResult,
  Deliberation,
  Message,
  Topic,
  Vote
} from "../../../packages/domain/src/index";

const apiBaseUrl = import.meta.env.VITE_API_URL ?? "http://localhost:3333";

async function request<T>(path: string, options?: RequestInit): Promise<T> {
  const response = await fetch(`${apiBaseUrl}${path}`, {
    headers: {
      "Content-Type": "application/json",
      ...options?.headers
    },
    ...options
  });

  if (!response.ok) {
    const payload = await response.json().catch(() => undefined) as { error?: string } | undefined;
    const detail = payload?.error ? `: ${payload.error}` : "";
    throw new Error(`A API respondeu com HTTP ${response.status}${detail}`);
  }

  return response.json() as Promise<T>;
}

export interface TopicDetail {
  topic: Topic;
  debaters: Debater[];
  deliberation: Deliberation | null;
  messages: Message[];
  votes: Vote[];
  result: DecisionResult | null;
}

export function getHealth() {
  return request<{
    ok: boolean;
    service: string;
    llm: {
      provider: string;
      concordiaModel?: string;
      debaterModel?: string;
    };
  }>("/health");
}

export function listTopics() {
  return request<{ topics: Topic[] }>("/topics");
}

export function createTopic(payload: {
  title: string;
  description: string;
  deliberativeQuestion: string;
  decisionPolicy: Topic["decisionPolicy"];
  debaterCount: number;
}) {
  return request<{ topic: Topic }>("/topics", {
    method: "POST",
    body: JSON.stringify(payload)
  });
}

export function getTopicDetail(topicId: string) {
  return request<TopicDetail>(`/topics/${topicId}`);
}

export function startDeliberation(topicId: string) {
  return request<{ topic: Topic; debaters: Debater[]; newMessages: Message[]; deliberation: Deliberation }>(
    `/topics/${topicId}/start`,
    { method: "POST" }
  );
}

export function sendChatMessage(topicId: string, content: string) {
  return request<{ topic: Topic; deliberation: Deliberation; newMessages: Message[] }>(`/topics/${topicId}/chat`, {
    method: "POST",
    body: JSON.stringify({ content })
  });
}

export function castVote(topicId: string, choice: "approve" | "reject") {
  return request<{ topic: Topic; votes: Vote[]; result: DecisionResult; newMessages: Message[] }>(
    `/topics/${topicId}/vote`,
    {
      method: "POST",
      body: JSON.stringify({ choice })
    }
  );
}

export function listAuditEvents(topicId: string) {
  return request<{ events: AuditEvent[] }>(`/topics/${topicId}/audit-events`);
}
