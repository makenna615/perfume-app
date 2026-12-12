import { afterEach, beforeEach, vi } from "vitest";

// Known, test-only secrets. Tests that need other values use vi.stubEnv (restored after each test).
beforeEach(() => {
  vi.stubEnv("APP_PASSWORD", "correct horse battery staple");
  vi.stubEnv("SESSION_SECRET", "test-session-secret-0123456789abcdef");
  vi.stubEnv("AI_PROVIDER", "mock");
  vi.stubEnv("OPENAI_API_KEY", "");
  vi.stubEnv("BLOB_READ_WRITE_TOKEN", "");
  vi.stubEnv("NEON_LOCAL_FETCH_ENDPOINT", "");
  // Routes log failures on purpose; keep test output readable. Tests can still assert on these spies.
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
});
