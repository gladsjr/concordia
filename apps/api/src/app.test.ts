import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "./app.js";

async function createDraftTopic(app: ReturnType<typeof createApp>, decisionPolicy = "simple_majority") {
  const response = await request(app)
    .post("/topics")
    .send({
      title: "Uso de espaco comum",
      description: "Decidir como a comunidade deve usar uma sala compartilhada.",
      deliberativeQuestion: "Qual uso deve ser priorizado para a sala compartilhada?",
      decisionPolicy,
      debaterCount: 4
    });

  return response;
}

describe("Concordia API", () => {
  beforeEach(() => {
    delete process.env.LLM_PROVIDER;
  });

  it("cria uma pauta em draft com regra de aprovacao obrigatoria", async () => {
    const app = createApp();
    const response = await createDraftTopic(app, "qualified_majority");

    expect(response.status).toBe(201);
    expect(response.body.topic.status).toBe("draft");
    expect(response.body.topic.decisionPolicy).toBe("qualified_majority");
    expect(response.body.topic.debaterCount).toBe(4);
  });

  it("rejeita pauta sem regra de aprovacao", async () => {
    const app = createApp();
    const response = await request(app)
      .post("/topics")
      .send({
        title: "Uso de espaco comum",
        description: "Decidir como a comunidade deve usar uma sala compartilhada.",
        deliberativeQuestion: "Qual uso deve ser priorizado?"
      });

    expect(response.status).toBe(400);
  });

  it("inicia a deliberacao criando debatedores e mensagem de abertura do agente", async () => {
    const app = createApp();
    const topicResponse = await createDraftTopic(app);
    const topicId = topicResponse.body.topic.id;

    const response = await request(app).post(`/topics/${topicId}/start`);

    expect(response.status).toBe(201);
    expect(response.body.topic.status).toBe("interviewing");
    expect(response.body.debaters).toHaveLength(4);

    const senders = response.body.newMessages.map((message: { senderType: string }) => message.senderType);
    expect(senders.filter((sender: string) => sender === "debater")).toHaveLength(4);
    expect(senders).toContain("concordia_agent");
    expect(
      response.body.newMessages.every((message: { visibilityScope: string }) => message.visibilityScope === "public_full")
    ).toBe(true);
  });

  it("entrevista o usuario e conduz rodadas de debate ate a convergencia", async () => {
    const app = createApp();
    const topicResponse = await createDraftTopic(app);
    const topicId = topicResponse.body.topic.id;
    await request(app).post(`/topics/${topicId}/start`);

    const firstChat = await request(app)
      .post(`/topics/${topicId}/chat`)
      .send({ content: "Prefiro reservar a sala para estudos. Nao aceito barulho depois das 22h." });

    expect(firstChat.status).toBe(201);
    expect(firstChat.body.topic.status).toBe("debating");
    expect(firstChat.body.deliberation.roundNumber).toBe(1);
    expect(firstChat.body.deliberation.converged).toBe(false);
    expect(firstChat.body.deliberation.currentProposal.length).toBeGreaterThan(0);

    const debaterMessages = firstChat.body.newMessages.filter(
      (message: { senderType: string }) => message.senderType === "debater"
    );
    expect(debaterMessages).toHaveLength(4);

    const secondChat = await request(app)
      .post(`/topics/${topicId}/chat`)
      .send({ content: "Aceito um piloto com revisao publica, desde que o silencio noturno seja garantido." });

    expect(secondChat.status).toBe(201);
    expect(secondChat.body.deliberation.roundNumber).toBe(2);
    expect(secondChat.body.deliberation.converged).toBe(true);
    expect(secondChat.body.topic.status).toBe("voting");
  });

  it("vota com maioria simples, computa debatedores e publica o resultado", async () => {
    const app = createApp();
    const topicResponse = await createDraftTopic(app);
    const topicId = topicResponse.body.topic.id;
    await request(app).post(`/topics/${topicId}/start`);
    await request(app).post(`/topics/${topicId}/chat`).send({ content: "Minha posicao inicial." });
    await request(app).post(`/topics/${topicId}/chat`).send({ content: "Aceito a proposta com revisao." });

    const voteResponse = await request(app).post(`/topics/${topicId}/vote`).send({ choice: "approve" });

    expect(voteResponse.status).toBe(201);
    expect(voteResponse.body.topic.status).toBe("decided");
    expect(voteResponse.body.votes).toHaveLength(5);
    expect(voteResponse.body.result.totalVotes).toBe(5);
    expect(voteResponse.body.result.approved).toBe(true);
    expect(voteResponse.body.result.mechanism).toBe("simple_majority");
  });

  it("aplica maioria qualificada de mais de 2/3", async () => {
    const app = createApp();
    const topicResponse = await createDraftTopic(app, "qualified_majority");
    const topicId = topicResponse.body.topic.id;
    await request(app).post(`/topics/${topicId}/start`);
    await request(app).post(`/topics/${topicId}/chat`).send({ content: "Minha posicao inicial." });
    await request(app).post(`/topics/${topicId}/chat`).send({ content: "Aceito a proposta com revisao." });

    const voteResponse = await request(app).post(`/topics/${topicId}/vote`).send({ choice: "reject" });

    expect(voteResponse.status).toBe(201);
    expect(voteResponse.body.result.approvals).toBe(4);
    expect(voteResponse.body.result.rejections).toBe(1);
    expect(voteResponse.body.result.approved).toBe(true);
  });

  it("expoe timeline publica completa e trilha de auditoria", async () => {
    const app = createApp();
    const topicResponse = await createDraftTopic(app);
    const topicId = topicResponse.body.topic.id;
    await request(app).post(`/topics/${topicId}/start`);
    await request(app).post(`/topics/${topicId}/chat`).send({ content: "Minha posicao inicial." });

    const detail = await request(app).get(`/topics/${topicId}`);
    expect(detail.status).toBe(200);
    expect(detail.body.messages.length).toBeGreaterThan(5);
    expect(detail.body.messages.every((message: { visibilityScope: string }) => message.visibilityScope === "public_full")).toBe(
      true
    );

    const audit = await request(app).get(`/topics/${topicId}/audit-events`);
    expect(audit.status).toBe(200);
    const eventTypes = audit.body.events.map((event: { eventType: string }) => event.eventType);
    expect(eventTypes).toContain("topic_created");
    expect(eventTypes).toContain("debaters_created");
    expect(eventTypes).toContain("debate_round_completed");
  });

  it("bloqueia chat fora das fases de entrevista e debate", async () => {
    const app = createApp();
    const topicResponse = await createDraftTopic(app);
    const topicId = topicResponse.body.topic.id;

    const response = await request(app).post(`/topics/${topicId}/chat`).send({ content: "Ola." });
    expect(response.status).toBe(409);
    expect(response.body.error).toBe("topic_not_open_for_messages");
  });
});
