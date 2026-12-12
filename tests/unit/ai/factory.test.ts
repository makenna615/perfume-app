import { afterEach, describe, expect, it, vi } from "vitest";
import { getAIService, resetAIService } from "@/lib/ai/factory";
import { MockAIService } from "@/lib/ai/mock-service";
import { OpenAIService } from "@/lib/ai/openai-service";

afterEach(() => resetAIService());

describe("getAIService", () => {
  it("uses the offline mock when AI_PROVIDER=mock, even with an API key", () => {
    vi.stubEnv("AI_PROVIDER", "mock");
    vi.stubEnv("OPENAI_API_KEY", "sk-test-not-real");
    expect(getAIService()).toBeInstanceOf(MockAIService);
  });

  it("defaults to OpenAI when a key is configured", () => {
    vi.stubEnv("AI_PROVIDER", "");
    vi.stubEnv("OPENAI_API_KEY", "sk-test-not-real");
    expect(getAIService()).toBeInstanceOf(OpenAIService);
  });

  it("falls back to the mock (with a warning) when OpenAI has no key", () => {
    vi.stubEnv("AI_PROVIDER", "openai");
    vi.stubEnv("OPENAI_API_KEY", "");
    expect(getAIService()).toBeInstanceOf(MockAIService);
    expect(console.warn).toHaveBeenCalled();
  });

  it("rejects an unknown provider instead of guessing", () => {
    vi.stubEnv("AI_PROVIDER", "some-other-llm");
    expect(() => getAIService()).toThrow("Unknown AI provider: some-other-llm");
  });

  it("creates the service once and reuses it until reset", () => {
    vi.stubEnv("AI_PROVIDER", "mock");
    const first = getAIService();
    expect(getAIService()).toBe(first);
    resetAIService();
    expect(getAIService()).not.toBe(first);
  });
});

describe("MockAIService", () => {
  const mock = new MockAIService();

  it("never pretends to search the web or render images", async () => {
    await expect(mock.searchWebJSON()).resolves.toEqual({ data: { found: false, perfume: null }, sources: [] });
    await expect(mock.renderFromReference()).rejects.toMatchObject({ status: 503 });
  });

  it("returns independent copies, so callers can't corrupt the sample data", async () => {
    const a = await mock.generateJSON({ task: "formula", system: "", prompt: "" });
    (a.ingredients as unknown[]).length = 0;
    const b = await mock.generateJSON({ task: "formula", system: "", prompt: "" });
    expect((b.ingredients as unknown[]).length).toBeGreaterThan(0);
  });
});
