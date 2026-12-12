import { describe, expect, it, vi } from "vitest";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import ThemeToggle from "@/components/ui/ThemeToggle";
import { THEME_KEY, THEME_SCRIPT } from "@/lib/theme";

const html = document.documentElement;

describe("ThemeToggle", () => {
  it("is an accessible switch that reflects the current theme", async () => {
    html.setAttribute("data-theme", "dark");
    render(<ThemeToggle />);

    const toggle = screen.getByRole("switch", { name: "Dark mode" });
    expect(toggle).toHaveAttribute("aria-checked", "true");
  });

  it("switches theme on click and remembers the choice", async () => {
    html.setAttribute("data-theme", "light");
    render(<ThemeToggle />);
    const toggle = screen.getByRole("switch", { name: "Dark mode" });

    await userEvent.click(toggle);
    expect(html).toHaveAttribute("data-theme", "dark");
    expect(localStorage.getItem(THEME_KEY)).toBe("dark");
    expect(toggle).toHaveAttribute("aria-checked", "true");

    await userEvent.click(toggle);
    expect(html).toHaveAttribute("data-theme", "light");
    expect(localStorage.getItem(THEME_KEY)).toBe("light");
    expect(toggle).toHaveAttribute("aria-checked", "false");
  });

  it("works from the keyboard", async () => {
    html.setAttribute("data-theme", "light");
    render(<ThemeToggle />);

    await userEvent.tab();
    expect(screen.getByRole("switch")).toHaveFocus();
    await userEvent.keyboard(" ");

    expect(html).toHaveAttribute("data-theme", "dark");
  });

  it("follows theme changes made elsewhere (e.g. the system setting)", async () => {
    html.setAttribute("data-theme", "light");
    render(<ThemeToggle />);

    await act(async () => html.setAttribute("data-theme", "dark"));

    expect(screen.getByRole("switch")).toHaveAttribute("aria-checked", "true");
  });

  it("still switches when storage is blocked (private browsing)", async () => {
    html.setAttribute("data-theme", "light");
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("blocked", "SecurityError");
    });
    render(<ThemeToggle />);

    await userEvent.click(screen.getByRole("switch"));

    expect(html).toHaveAttribute("data-theme", "dark");
  });
});

describe("THEME_SCRIPT (runs in <head> before first paint)", () => {
  /** Fakes the OS colour-scheme setting, and lets a test flip it later. */
  function mockSystemTheme(dark: boolean) {
    let listener: ((e: { matches: boolean }) => void) | undefined;
    const query = {
      matches: dark,
      addEventListener: (_: string, fn: typeof listener) => (listener = fn),
    };
    vi.stubGlobal("matchMedia", vi.fn(() => query));
    return { change: (nowDark: boolean) => listener?.({ matches: nowDark }) };
  }
  const run = () => new Function(THEME_SCRIPT)();

  it.each([
    [false, null, "light"],
    [true, null, "dark"],
    [true, "light", "light"],
    [false, "dark", "dark"],
    [true, "purple", "dark"], // invalid saved value is ignored
  ])("system dark=%s, saved=%s → %s", (systemDark, saved, expected) => {
    mockSystemTheme(systemDark);
    if (saved) localStorage.setItem(THEME_KEY, saved);

    run();

    expect(html).toHaveAttribute("data-theme", expected);
  });

  it("follows system changes until the visitor picks a theme", () => {
    const system = mockSystemTheme(false);
    run();

    system.change(true);
    expect(html).toHaveAttribute("data-theme", "dark");

    localStorage.setItem(THEME_KEY, "light");
    system.change(true);
    expect(html).toHaveAttribute("data-theme", "dark"); // an explicit choice is never overridden…
    html.setAttribute("data-theme", "light");
    system.change(false);
    system.change(true);
    expect(html).toHaveAttribute("data-theme", "light"); // …by later system changes
  });

  it("never throws, even when storage is blocked", () => {
    mockSystemTheme(true);
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new DOMException("blocked", "SecurityError");
    });

    expect(run).not.toThrow();
    expect(html).toHaveAttribute("data-theme", "dark");
  });
});
