import type { GenerateJsonInput, GenerateTextInput, LLMProvider } from "./types.js";

export class MockLLMProvider implements LLMProvider {
  async generateText(input: GenerateTextInput): Promise<string> {
    return input.input;
  }

  async generateJson(input: GenerateJsonInput): Promise<unknown> {
    if (input.schemaName === "debater_roster") {
      const countMatch = input.input.match(/Quantidade de debatedores: (\d+)/);
      const debaterCount = Number(countMatch?.[1] ?? 4);

      return {
        debaters: buildMockDebaters(debaterCount),
        openingMessageToUser: [
          "Ola, eu sou o agente Concordia e vou mediar esta deliberacao.",
          "Os debatedores simulados ja registraram suas posicoes iniciais no mural publico.",
          "Antes de levar a discussao adiante, quero entender sua opiniao: qual e sua posicao sobre a pauta e o que seria inaceitavel para voce?"
        ].join(" ")
      };
    }

    if (input.schemaName === "interview_turn") {
      const messageMatch = input.input.match(/Ultima mensagem do participante humano:\n([\s\S]*)$/);
      const userMessage = (messageMatch?.[1] ?? "").trim();

      return {
        replyToUser: [
          "Entendi sua posicao e vou leva-la ao debate publico com os demais participantes.",
          "Volto com os principais argumentos e possibilidades de negociacao."
        ].join(" "),
        understoodPosition: true,
        userPositionSummary: userMessage || "Posicao registrada sem detalhes adicionais."
      };
    }

    if (input.schemaName === "debater_turn") {
      const profile = parseJsonBlock(input.input, "Sua ficha de debatedor:");
      const debaterName = typeof profile.displayName === "string" ? profile.displayName : "Debatedor";
      const constraint = typeof profile.constraint === "string" ? profile.constraint : "preciso de garantias claras";
      const concession = typeof profile.concession === "string" ? profile.concession : "aceito testar em escala limitada";

      return {
        publicMessage: [
          `Mantenho minha posicao, mas consigo negociar se meu limite for levado a serio.`,
          `Meu limite segue sendo: ${constraint}`,
          `Minha concessao nesta rodada: ${concession}`
        ].join("\n"),
        acceptance: "conditional",
        conditions: [constraint],
        concessionsOffered: [concession],
        concerns: [`${debaterName} pede criterios e prazos mais claros na proposta.`]
      };
    }

    if (input.schemaName === "mediator_round") {
      const roundMatch = input.input.match(/Rodada: (\d+)/);
      const roundNumber = Number(roundMatch?.[1] ?? 1);
      const forced = input.input.includes("Encerramento forcado: sim");
      const converged = forced || roundNumber >= 2;

      return {
        publicMessage: [
          `Agente Concordia: consolidei a rodada ${roundNumber} a partir das falas publicas.`,
          "A proposta avanca apenas onde ha concessao explicita e preserva os limites inegociaveis."
        ].join("\n"),
        messageToUser: converged
          ? "As posicoes estabilizaram e as concessoes possiveis ja estao na proposta. Vou encaminhar a deliberacao para votacao."
          : "Os debatedores aceitam avancar se houver revisao publica. Voce aceitaria um piloto com prazo definido? O que estaria disposto a ceder?",
        negotiationOffers: [
          "Se o grupo aceitar revisao publica com prazo, os criticos aceitam iniciar um piloto.",
          "Se houver gatilho de pausa em caso de dano mensuravel, os favoraveis aceitam limitar o escopo inicial."
        ],
        compromiseProposal:
          "Executar um piloto limitado com metricas publicas, prazo de revisao, participacao dos afetados e gatilho de pausa se houver dano mensuravel.",
        tensions: ["Velocidade contra reversibilidade.", "Custo de medicao contra necessidade de evidencias."],
        unresolvedIssues: converged ? [] : ["Definir quem valida as metricas do piloto."],
        converged,
        convergenceReason: converged
          ? "As posicoes estao estaveis, as concessoes possiveis ja foram incorporadas e os pontos restantes sao irredutiveis."
          : ""
      };
    }

    if (input.schemaName === "debater_vote") {
      return {
        choice: "approve",
        justification: "A proposta final respeita meu limite inegociavel e incorpora a revisao publica que pedi."
      };
    }

    return {};
  }
}

function buildMockDebaters(debaterCount: number) {
  const templates = [
    {
      displayName: "Ana Costa",
      perspective: "Pessoa afetada diretamente pela decisao.",
      stance: "Aceita mudanca apenas com garantias explicitas.",
      motivation: "Quer evitar que a decisao crie perdas concentradas.",
      constraint: "Nao aceita implementacao irreversivel.",
      concession: "Aceita piloto se houver revisao publica.",
      values: ["reversibilidade", "protecao de afetados", "transparencia"],
      cooperationStyle: "principled",
      openingStatement: "So apoio a mudanca se houver garantias explicitas e revisao publica. Nao aceito nada irreversivel."
    },
    {
      displayName: "Bruno Lima",
      perspective: "Participante preocupado com custo e execucao.",
      stance: "Prefere uma versao pequena e mensuravel.",
      motivation: "Quer reduzir risco operacional.",
      constraint: "Nao aceita aumento de custo sem metrica.",
      concession: "Aceita ampliar se o piloto demonstrar resultado.",
      values: ["viabilidade", "metrica", "controle de custo"],
      cooperationStyle: "pragmatic",
      openingStatement: "Prefiro comecar pequeno e medir. Sem metrica de custo, nao acompanho."
    },
    {
      displayName: "Carla Nunes",
      perspective: "Participante favoravel a beneficios rapidos.",
      stance: "Defende implementacao imediata.",
      motivation: "Ve custo alto na demora.",
      constraint: "Nao aceita adiar indefinidamente.",
      concession: "Aceita faseamento se houver data de expansao.",
      values: ["velocidade", "beneficio rapido", "execucao"],
      cooperationStyle: "adversarial",
      openingStatement: "Cada mes de atraso custa caro. Defendo implementar ja, com faseamento no maximo."
    },
    {
      displayName: "Diego Rocha",
      perspective: "Participante indeciso e sensivel a transparencia.",
      stance: "Pode apoiar se o processo for auditavel.",
      motivation: "Quer entender como os interesses foram ponderados.",
      constraint: "Nao aceita resumo opaco.",
      concession: "Aceita delegar avaliacao se houver registro de auditoria.",
      values: ["auditoria", "explicabilidade", "confianca"],
      cooperationStyle: "bridge_builder",
      openingStatement: "Ainda estou indeciso. Sigo quem mostrar um processo auditavel e transparente."
    },
    {
      displayName: "Elisa Martins",
      perspective: "Participante com foco em viabilidade politica.",
      stance: "Busca alternativa intermediaria.",
      motivation: "Quer uma decisao que a maioria consiga tolerar.",
      constraint: "Nao aceita proposta que ignore minorias afetadas.",
      concession: "Aceita reduzir escopo inicial.",
      values: ["coalizao", "inclusao", "estabilidade"],
      cooperationStyle: "bridge_builder",
      openingStatement: "Procuro o meio-termo que a maioria tolere sem atropelar as minorias afetadas."
    },
    {
      displayName: "Felipe Torres",
      perspective: "Participante com preferencia forte por acao.",
      stance: "Apoia decisao ampla com monitoramento posterior.",
      motivation: "Acha que a deliberacao ja revelou convergencia suficiente.",
      constraint: "Nao aceita bloquear tudo por riscos hipoteticos.",
      concession: "Aceita gatilho de pausa se houver dano mensuravel.",
      values: ["acao", "responsabilizacao", "monitoramento"],
      cooperationStyle: "adversarial",
      openingStatement: "Riscos hipoteticos nao podem travar tudo. Vamos agir e monitorar de perto."
    },
    {
      displayName: "Gabriela Alves",
      perspective: "Participante preocupada com equidade.",
      stance: "Apoia apenas se os impactos forem distribuidos.",
      motivation: "Quer evitar que beneficios e custos caiam em grupos diferentes.",
      constraint: "Nao aceita exclusao de afetados diretos.",
      concession: "Aceita piloto se houver assentos reservados para afetados.",
      values: ["equidade", "representacao", "distribuicao de impacto"],
      cooperationStyle: "principled",
      openingStatement: "So apoio se os afetados diretos tiverem assento na mesa e os impactos forem distribuidos."
    },
    {
      displayName: "Henrique Dias",
      perspective: "Participante orientado por dados.",
      stance: "Prefere testar antes de votar definitivamente.",
      motivation: "Quer evidencias comparaveis.",
      constraint: "Nao aceita decisao sem indicadores.",
      concession: "Aceita decisao rapida se houver coleta de dados em paralelo.",
      values: ["evidencia", "comparabilidade", "aprendizado"],
      cooperationStyle: "pragmatic",
      openingStatement: "Sem indicadores nao ha decisao seria. Proponho testar e comparar antes do voto final."
    }
  ];

  return templates.slice(0, debaterCount);
}

function parseJsonBlock(input: string, label: string): Record<string, unknown> {
  const start = input.indexOf(label);
  if (start === -1) {
    return {};
  }

  const afterLabel = input.slice(start + label.length);
  const jsonStart = afterLabel.indexOf("{");
  if (jsonStart === -1) {
    return {};
  }

  let depth = 0;
  let end = -1;
  const jsonCandidate = afterLabel.slice(jsonStart);
  for (let index = 0; index < jsonCandidate.length; index += 1) {
    const char = jsonCandidate[index];
    if (char === "{") {
      depth += 1;
    }
    if (char === "}") {
      depth -= 1;
      if (depth === 0) {
        end = index + 1;
        break;
      }
    }
  }

  if (end === -1) {
    return {};
  }

  try {
    return JSON.parse(jsonCandidate.slice(0, end)) as Record<string, unknown>;
  } catch {
    return {};
  }
}
