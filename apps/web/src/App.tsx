import { FormEvent, useEffect, useMemo, useRef, useState } from "react";
import {
  CheckCircle2,
  Gavel,
  Handshake,
  Hourglass,
  MessageSquareText,
  Plus,
  RadioTower,
  Scale,
  Send,
  Sparkles,
  ThumbsDown,
  ThumbsUp,
  Users,
  XCircle
} from "lucide-react";
import type { Message, Topic } from "../../../packages/domain/src/index";
import {
  castVote,
  createTopic,
  getHealth,
  getTopicDetail,
  listTopics,
  sendChatMessage,
  startDeliberation,
  type TopicDetail
} from "./api";

type RuntimeInfo = Awaited<ReturnType<typeof getHealth>>["llm"];

const statusLabels: Record<Topic["status"], string> = {
  draft: "Rascunho",
  interviewing: "Entrevista",
  debating: "Debate",
  voting: "Votação",
  decided: "Decidida"
};

const ruleLabels: Record<Topic["decisionPolicy"], string> = {
  simple_majority: "Maioria simples (>50%)",
  qualified_majority: "Maioria qualificada (>2/3)"
};

export function App() {
  const [topics, setTopics] = useState<Topic[]>([]);
  const [selectedTopicId, setSelectedTopicId] = useState<string>();
  const [detail, setDetail] = useState<TopicDetail | null>(null);
  const [runtimeInfo, setRuntimeInfo] = useState<RuntimeInfo>();
  const [topicForm, setTopicForm] = useState({
    title: "",
    description: "",
    deliberativeQuestion: "",
    decisionPolicy: "simple_majority" as Topic["decisionPolicy"],
    debaterCount: 4
  });
  const [messageDraft, setMessageDraft] = useState("");
  const [busy, setBusy] = useState<"idle" | "creating" | "starting" | "chatting" | "voting">("idle");
  const [errorText, setErrorText] = useState<string>();
  const timelineRef = useRef<HTMLDivElement>(null);

  const topic = detail?.topic;
  const canChat = topic?.status === "interviewing" || topic?.status === "debating";

  const orderedMessages = useMemo(
    () => (detail ? [...detail.messages].sort((a, b) => a.createdAt.localeCompare(b.createdAt)) : []),
    [detail]
  );

  useEffect(() => {
    refreshTopics();
    getHealth()
      .then((health) => setRuntimeInfo(health.llm))
      .catch(() => setRuntimeInfo(undefined));
  }, []);

  useEffect(() => {
    if (!selectedTopicId) {
      setDetail(null);
      return;
    }

    refreshDetail(selectedTopicId);
  }, [selectedTopicId]);

  useEffect(() => {
    timelineRef.current?.scrollTo({ top: timelineRef.current.scrollHeight, behavior: "smooth" });
  }, [orderedMessages.length, busy]);

  async function refreshTopics() {
    try {
      const response = await listTopics();
      setTopics(response.topics);
    } catch (error) {
      setErrorText(errorMessage(error));
    }
  }

  async function refreshDetail(topicId: string) {
    try {
      setDetail(await getTopicDetail(topicId));
    } catch (error) {
      setErrorText(errorMessage(error));
    }
  }

  async function handleCreateTopic(event: FormEvent) {
    event.preventDefault();
    setErrorText(undefined);
    setBusy("creating");
    try {
      const response = await createTopic(topicForm);
      setTopicForm({
        title: "",
        description: "",
        deliberativeQuestion: "",
        decisionPolicy: "simple_majority",
        debaterCount: 4
      });
      await refreshTopics();
      setSelectedTopicId(response.topic.id);
    } catch (error) {
      setErrorText(errorMessage(error));
    } finally {
      setBusy("idle");
    }
  }

  async function handleStart() {
    if (!topic) {
      return;
    }

    setErrorText(undefined);
    setBusy("starting");
    try {
      await startDeliberation(topic.id);
      await Promise.all([refreshDetail(topic.id), refreshTopics()]);
    } catch (error) {
      setErrorText(errorMessage(error));
    } finally {
      setBusy("idle");
    }
  }

  async function handleSendMessage(event: FormEvent) {
    event.preventDefault();
    if (!topic || !messageDraft.trim()) {
      return;
    }

    setErrorText(undefined);
    setBusy("chatting");
    const content = messageDraft.trim();
    setMessageDraft("");
    try {
      await sendChatMessage(topic.id, content);
      await Promise.all([refreshDetail(topic.id), refreshTopics()]);
    } catch (error) {
      setErrorText(errorMessage(error));
      setMessageDraft(content);
    } finally {
      setBusy("idle");
    }
  }

  async function handleVote(choice: "approve" | "reject") {
    if (!topic) {
      return;
    }

    setErrorText(undefined);
    setBusy("voting");
    try {
      await castVote(topic.id, choice);
      await Promise.all([refreshDetail(topic.id), refreshTopics()]);
    } catch (error) {
      setErrorText(errorMessage(error));
    } finally {
      setBusy("idle");
    }
  }

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <Handshake size={28} color="#277267" />
          <div>
            <strong>Concórdia</strong>
            <span>Deliberação assistida por IA</span>
          </div>
        </div>

        {runtimeInfo ? (
          <p className={runtimeInfo.provider === "openai" ? "runtime-note" : "runtime-warning"}>
            {runtimeInfo.provider === "openai"
              ? `LLM real: OpenAI · ${runtimeInfo.concordiaModel}`
              : "Atenção: provedor LLM simulado (mock). Configure LLM_PROVIDER=openai."}
          </p>
        ) : (
          <p className="runtime-warning">API fora do ar? Rode npm run dev.</p>
        )}

        <form className="topic-form" onSubmit={handleCreateTopic}>
          <div className="section-title">
            <Plus size={16} />
            Nova pauta
          </div>
          <label>
            Título
            <input
              required
              minLength={3}
              value={topicForm.title}
              onChange={(event) => setTopicForm({ ...topicForm, title: event.target.value })}
              placeholder="Ex.: Horário da sala de estudos"
            />
          </label>
          <label>
            Descrição
            <textarea
              required
              minLength={10}
              value={topicForm.description}
              onChange={(event) => setTopicForm({ ...topicForm, description: event.target.value })}
              placeholder="Contexto e o que está em jogo"
            />
          </label>
          <label>
            Pergunta deliberativa
            <input
              required
              minLength={5}
              value={topicForm.deliberativeQuestion}
              onChange={(event) => setTopicForm({ ...topicForm, deliberativeQuestion: event.target.value })}
              placeholder="O que exatamente será decidido?"
            />
          </label>
          <label>
            Regra de aprovação
            <select
              value={topicForm.decisionPolicy}
              onChange={(event) =>
                setTopicForm({ ...topicForm, decisionPolicy: event.target.value as Topic["decisionPolicy"] })
              }
            >
              <option value="simple_majority">Maioria simples (mais de 50%)</option>
              <option value="qualified_majority">Maioria qualificada (mais de 2/3)</option>
            </select>
          </label>
          <label>
            Debatedores simulados
            <input
              type="number"
              min={3}
              max={8}
              value={topicForm.debaterCount}
              onChange={(event) => setTopicForm({ ...topicForm, debaterCount: Number(event.target.value) })}
            />
          </label>
          <button className="primary-button" disabled={busy !== "idle"}>
            <Sparkles size={16} />
            {busy === "creating" ? "Criando..." : "Criar pauta"}
          </button>
        </form>

        <div>
          <div className="section-title">
            <MessageSquareText size={16} />
            Pautas
          </div>
          <div className="topic-list">
            {topics.length === 0 ? <p className="muted">Nenhuma pauta ainda.</p> : null}
            {topics.map((item) => (
              <button
                key={item.id}
                className={`topic-item${item.id === selectedTopicId ? " active" : ""}`}
                onClick={() => setSelectedTopicId(item.id)}
              >
                <span>{item.title}</span>
                <small>
                  {statusLabels[item.status]} · {ruleLabels[item.decisionPolicy]}
                </small>
              </button>
            ))}
          </div>
        </div>
      </aside>

      <main className="workspace">
        {errorText ? <p className="runtime-warning">{errorText}</p> : null}

        {!detail || !topic ? (
          <div className="empty-state">
            <Handshake size={48} color="#277267" />
            <h1>Crie uma pauta para começar</h1>
            <p>
              O agente Concórdia cria debatedores simulados, entrevista você, media o debate público e conduz tudo até a
              votação.
            </p>
          </div>
        ) : (
          <>
            <header className="topic-header">
              <div>
                <span className="eyebrow">
                  {statusLabels[topic.status]} · {ruleLabels[topic.decisionPolicy]}
                </span>
                <h1>{topic.title}</h1>
                <p>{topic.deliberativeQuestion}</p>
              </div>
              {topic.status === "draft" ? (
                <button className="primary-button" onClick={handleStart} disabled={busy !== "idle"}>
                  <RadioTower size={16} />
                  {busy === "starting" ? "Criando debatedores..." : "Iniciar deliberação"}
                </button>
              ) : null}
            </header>

            <div className="content-grid">
              <section className="conversation">
                <div className="section-title">
                  <MessageSquareText size={16} />
                  Linha do tempo pública
                </div>
                <div className="message-list timeline" ref={timelineRef}>
                  {orderedMessages.length === 0 ? (
                    <p className="muted">
                      {topic.status === "draft"
                        ? "Inicie a deliberação para o agente Concórdia criar os debatedores."
                        : "Sem mensagens ainda."}
                    </p>
                  ) : null}
                  {orderedMessages.map((message) => (
                    <TimelineMessage key={message.id} message={message} />
                  ))}
                  {busy === "chatting" ? (
                    <div className="message concordia_agent thinking">
                      <span>Agente Concórdia</span>
                      <p>
                        <Hourglass size={14} /> Conduzindo a rodada: consultando os debatedores e preparando a mediação...
                      </p>
                    </div>
                  ) : null}
                  {busy === "voting" ? (
                    <div className="message concordia_agent thinking">
                      <span>Agente Concórdia</span>
                      <p>
                        <Hourglass size={14} /> Coletando os votos dos debatedores...
                      </p>
                    </div>
                  ) : null}
                </div>

                {canChat ? (
                  <form className="message-form" onSubmit={handleSendMessage}>
                    <textarea
                      value={messageDraft}
                      onChange={(event) => setMessageDraft(event.target.value)}
                      placeholder={
                        topic.status === "interviewing"
                          ? "Responda ao agente Concórdia: qual é a sua opinião sobre a pauta?"
                          : "Responda aos argumentos e diga o que você aceitaria ceder."
                      }
                      disabled={busy !== "idle"}
                    />
                    <button className="primary-button icon-button" disabled={busy !== "idle" || !messageDraft.trim()}>
                      <Send size={16} />
                    </button>
                  </form>
                ) : null}

                {topic.status === "voting" ? (
                  <div className="vote-panel">
                    <div className="section-title">
                      <Gavel size={16} />
                      Votação · {ruleLabels[topic.decisionPolicy]}
                    </div>
                    <p>{detail.deliberation?.currentProposal}</p>
                    <div className="vote-actions">
                      <button className="primary-button" onClick={() => handleVote("approve")} disabled={busy !== "idle"}>
                        <ThumbsUp size={16} />
                        Aprovar
                      </button>
                      <button className="secondary-button" onClick={() => handleVote("reject")} disabled={busy !== "idle"}>
                        <ThumbsDown size={16} />
                        Rejeitar
                      </button>
                    </div>
                  </div>
                ) : null}

                {topic.status === "decided" && detail.result ? (
                  <div className={`vote-panel ${detail.result.approved ? "approved" : "rejected"}`}>
                    <div className="section-title">
                      {detail.result.approved ? <CheckCircle2 size={16} /> : <XCircle size={16} />}
                      {detail.result.approved ? "Proposta aprovada" : "Proposta rejeitada"}
                    </div>
                    <p>
                      {detail.result.approvals} aprovação(ões) e {detail.result.rejections} rejeição(ões) em{" "}
                      {detail.result.totalVotes} votos · {detail.result.thresholdDescription}.
                    </p>
                    <p className="proposal-highlight">{detail.result.proposal}</p>
                  </div>
                ) : null}
              </section>

              <section className="panel">
                <div className="section-title">
                  <Users size={16} />
                  Debatedores simulados
                </div>
                {detail.debaters.length === 0 ? (
                  <p className="muted">Serão criados pela IA ao iniciar a deliberação.</p>
                ) : (
                  <div className="participant-list">
                    {detail.debaters.map((debater) => (
                      <div key={debater.id} className="participant-card">
                        <div>
                          <strong>{debater.displayName}</strong>
                          <small>{debater.cooperationStyle}</small>
                        </div>
                        <p>{debater.stance}</p>
                        <small>Limite: {debater.constraint}</small>
                      </div>
                    ))}
                  </div>
                )}

                {detail.deliberation && detail.deliberation.roundNumber > 0 ? (
                  <>
                    <div className="section-title">
                      <Scale size={16} />
                      Estado da negociação
                    </div>
                    <dl>
                      <div>
                        <dt>Rodada</dt>
                        <dd>{detail.deliberation.roundNumber}</dd>
                      </div>
                      <div>
                        <dt>Proposta atual</dt>
                        <dd className="proposal-highlight">{detail.deliberation.currentProposal || "—"}</dd>
                      </div>
                      {detail.deliberation.tensions.length > 0 ? (
                        <div>
                          <dt>Tensões</dt>
                          <dd>
                            <ul>
                              {detail.deliberation.tensions.map((tension) => (
                                <li key={tension}>{tension}</li>
                              ))}
                            </ul>
                          </dd>
                        </div>
                      ) : null}
                      {detail.deliberation.negotiationOffers.length > 0 ? (
                        <div>
                          <dt>Ofertas de negociação</dt>
                          <dd>
                            <ul>
                              {detail.deliberation.negotiationOffers.map((offer) => (
                                <li key={offer}>{offer}</li>
                              ))}
                            </ul>
                          </dd>
                        </div>
                      ) : null}
                      {detail.deliberation.unresolvedIssues.length > 0 ? (
                        <div>
                          <dt>Pendências</dt>
                          <dd>
                            <ul>
                              {detail.deliberation.unresolvedIssues.map((issue) => (
                                <li key={issue}>{issue}</li>
                              ))}
                            </ul>
                          </dd>
                        </div>
                      ) : null}
                      {detail.deliberation.converged && detail.deliberation.convergenceReason ? (
                        <div>
                          <dt>Convergência</dt>
                          <dd>{detail.deliberation.convergenceReason}</dd>
                        </div>
                      ) : null}
                    </dl>
                  </>
                ) : null}

                {detail.votes.length > 0 ? (
                  <>
                    <div className="section-title">
                      <Gavel size={16} />
                      Votos
                    </div>
                    <div className="participant-list">
                      {detail.votes.map((vote) => (
                        <div key={vote.id} className="participant-card">
                          <div>
                            <strong>{vote.voterName}</strong>
                            <small>{vote.choice === "approve" ? "aprovou" : "rejeitou"}</small>
                          </div>
                          {vote.justification ? <p>{vote.justification}</p> : null}
                        </div>
                      ))}
                    </div>
                  </>
                ) : null}
              </section>
            </div>
          </>
        )}
      </main>
    </div>
  );
}

function TimelineMessage({ message }: { message: Message }) {
  return (
    <div className={`message ${message.senderType}`}>
      <span>
        {message.senderName}
        {typeof message.roundNumber === "number" && message.roundNumber > 0 ? ` · rodada ${message.roundNumber}` : ""}
      </span>
      <p>{message.content}</p>
    </div>
  );
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "Erro inesperado.";
}
