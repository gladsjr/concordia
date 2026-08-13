import cors from "cors";
import express, { type NextFunction, type Request, type RequestHandler, type Response } from "express";
import { z } from "zod";
import { decisionMechanisms } from "../../../packages/domain/src/index.js";
import { AgentRuntime } from "./services/agents.js";
import { AuditLogService } from "./services/auditLog.js";
import { DeliberationError, DeliberationService } from "./services/deliberation.js";
import { createLLMProviders, getLLMRuntimeConfig } from "./services/llm/factory.js";
import { InMemoryStore } from "./store.js";

const createTopicSchema = z.object({
  title: z.string().min(3),
  description: z.string().min(10),
  deliberativeQuestion: z.string().min(5),
  decisionPolicy: z.enum(decisionMechanisms),
  debaterCount: z.number().int().min(3).max(8).default(4)
});

const chatSchema = z.object({
  content: z.string().min(1)
});

const voteSchema = z.object({
  choice: z.enum(["approve", "reject"])
});

function asyncHandler(handler: (request: Request, response: Response, next: NextFunction) => Promise<void>): RequestHandler {
  return (request, response, next) => {
    void handler(request, response, next).catch(next);
  };
}

export function createApp() {
  const store = new InMemoryStore();
  const auditLog = new AuditLogService();
  const agents = new AgentRuntime(createLLMProviders());
  const deliberationService = new DeliberationService(store, agents, auditLog);
  const app = express();

  app.use(cors({ origin: process.env.WEB_ORIGIN ?? "http://localhost:5173" }));
  app.use(express.json());

  app.get("/health", (_request, response) => {
    response.json({ ok: true, service: "concordia-api", llm: getLLMRuntimeConfig() });
  });

  app.get("/topics", (_request, response) => {
    response.json({ topics: store.topics });
  });

  app.post("/topics", (request, response) => {
    const payload = createTopicSchema.parse(request.body);
    const topic = store.createTopic(payload);
    auditLog.record({
      topicId: topic.id,
      eventType: "topic_created",
      actorType: "user",
      actorId: topic.creatorUserId,
      payload: { topicId: topic.id, decisionPolicy: topic.decisionPolicy, debaterCount: topic.debaterCount },
      visibilityScope: "public_full"
    });

    response.status(201).json({ topic });
  });

  app.get("/topics/:topicId", (request, response) => {
    const topic = store.getTopic(request.params.topicId);
    if (!topic) {
      response.status(404).json({ error: "topic_not_found" });
      return;
    }

    response.json({
      topic,
      debaters: store.listDebaters(topic.id),
      deliberation: store.getDeliberation(topic.id) ?? null,
      messages: store.listMessages(topic.id),
      votes: store.listVotes(topic.id),
      result: store.getDecisionResult(topic.id) ?? null
    });
  });

  app.post("/topics/:topicId/start", asyncHandler(async (request, response) => {
    const topic = store.getTopic(String(request.params.topicId));
    if (!topic) {
      response.status(404).json({ error: "topic_not_found" });
      return;
    }

    const result = await deliberationService.start(topic);
    response.status(201).json(result);
  }));

  app.post("/topics/:topicId/chat", asyncHandler(async (request, response) => {
    const topic = store.getTopic(String(request.params.topicId));
    if (!topic) {
      response.status(404).json({ error: "topic_not_found" });
      return;
    }

    const payload = chatSchema.parse(request.body);
    const result = await deliberationService.handleUserMessage(topic, payload.content);
    response.status(201).json(result);
  }));

  app.post("/topics/:topicId/vote", asyncHandler(async (request, response) => {
    const topic = store.getTopic(String(request.params.topicId));
    if (!topic) {
      response.status(404).json({ error: "topic_not_found" });
      return;
    }

    const payload = voteSchema.parse(request.body);
    const result = await deliberationService.castVoteAndDecide(topic, payload.choice);
    response.status(201).json(result);
  }));

  app.get("/topics/:topicId/audit-events", (request, response) => {
    response.json({ events: auditLog.list(request.params.topicId) });
  });

  app.use((error: unknown, _request: Request, response: Response, _next: NextFunction) => {
    if (error instanceof z.ZodError) {
      response.status(400).json({ error: "invalid_request", issues: error.issues });
      return;
    }

    if (error instanceof DeliberationError) {
      response.status(error.status).json({ error: error.code });
      return;
    }

    console.error(error);
    response.status(500).json({ error: "internal_error" });
  });

  return app;
}
