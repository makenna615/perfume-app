import type { AIRequest, AIService, AITask, WebJSONResult } from "@/lib/ai/types";

type JSONResponder = Record<string, unknown> | ((request: AIRequest) => Record<string, unknown> | Promise<Record<string, unknown>>);
type WebResponder = WebJSONResult | ((request: AIRequest) => WebJSONResult | Promise<WebJSONResult>);

/**
 * Scriptable AI service. A test states exactly what the model "answers" for each task;
 * any call the test didn't set up throws, so unexpected AI usage fails the test loudly.
 */
export class FakeAI implements AIService {
  readonly calls: AIRequest[] = [];
  readonly webCalls: AIRequest[] = [];
  readonly renderCalls: Array<{ reference: Buffer; prompt: string }> = [];
  private json = new Map<AITask, JSONResponder>();
  private web = new Map<AITask, WebResponder>();
  private render: ((reference: Buffer, prompt: string) => Promise<Buffer>) | null = null;

  reset() {
    this.calls.length = 0;
    this.webCalls.length = 0;
    this.renderCalls.length = 0;
    this.json.clear();
    this.web.clear();
    this.render = null;
  }

  onJSON(task: AITask, responder: JSONResponder) {
    this.json.set(task, responder);
    return this;
  }

  onWeb(task: AITask, responder: WebResponder) {
    this.web.set(task, responder);
    return this;
  }

  onRender(fn: (reference: Buffer, prompt: string) => Promise<Buffer>) {
    this.render = fn;
    return this;
  }

  callsFor(task: AITask) {
    return this.calls.filter((c) => c.task === task);
  }

  async generateJSON(request: AIRequest): Promise<Record<string, unknown>> {
    this.calls.push(request);
    const responder = this.json.get(request.task);
    if (!responder) throw new Error(`FakeAI: unexpected generateJSON("${request.task}")`);
    return typeof responder === "function" ? responder(request) : structuredClone(responder);
  }

  async searchWebJSON(request: AIRequest): Promise<WebJSONResult> {
    this.webCalls.push(request);
    const responder = this.web.get(request.task);
    if (!responder) throw new Error(`FakeAI: unexpected searchWebJSON("${request.task}")`);
    return typeof responder === "function" ? responder(request) : structuredClone(responder);
  }

  async renderFromReference(reference: Buffer, prompt: string): Promise<Buffer> {
    this.renderCalls.push({ reference, prompt });
    if (!this.render) throw new Error("FakeAI: unexpected renderFromReference()");
    return this.render(reference, prompt);
  }
}

/** One shared instance per test file; wired in with vi.mock("@/lib/ai/factory", ...). */
export const fakeAI = new FakeAI();
