import { MockLLMProvider } from "./mockProvider.js";
import { OpenAILLMProvider } from "./openaiProvider.js";
import type { LLMProvider } from "./types.js";

export interface LLMProviders {
  concordia: LLMProvider;
  debater: LLMProvider;
}

export interface LLMRuntimeConfig {
  provider: string;
  concordiaModel?: string;
  debaterModel?: string;
}

export function getLLMRuntimeConfig(): LLMRuntimeConfig {
  const provider = process.env.LLM_PROVIDER ?? "mock";
  if (provider !== "openai") {
    return { provider };
  }

  const defaultModel = process.env.OPENAI_MODEL ?? "gpt-5.4";
  return {
    provider,
    concordiaModel: process.env.CONCORDIA_AGENT_MODEL ?? defaultModel,
    debaterModel: process.env.DEBATER_MODEL ?? defaultModel
  };
}

export function createLLMProviders(): LLMProviders {
  const runtimeConfig = getLLMRuntimeConfig();

  if (runtimeConfig.provider === "openai") {
    const apiKey = process.env.OPENAI_API_KEY;
    if (!apiKey) {
      throw new Error("OPENAI_API_KEY precisa estar definido quando LLM_PROVIDER=openai.");
    }

    return {
      concordia: new OpenAILLMProvider({ apiKey, model: runtimeConfig.concordiaModel }),
      debater: new OpenAILLMProvider({ apiKey, model: runtimeConfig.debaterModel })
    };
  }

  const mock = new MockLLMProvider();
  return {
    concordia: mock,
    debater: mock
  };
}
