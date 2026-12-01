import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { PrefsProvider, usePrefs } from "../lib/prefs";

const Show = () => <span data-testid="t">{usePrefs().theme}</span>;

describe("prefs", () => {
  it("ignores invalid saved values instead of breaking the theme", () => {
    localStorage.setItem("ct_prefs", JSON.stringify({ theme: "blue", density: 7 }));
    render(<PrefsProvider><Show /></PrefsProvider>);
    expect(screen.getByTestId("t").textContent).toBe("dark");
    expect(document.documentElement.dataset.theme).toBe("dark");
  });
  it("keeps valid saved values", () => {
    localStorage.setItem("ct_prefs", JSON.stringify({ theme: "light" }));
    render(<PrefsProvider><Show /></PrefsProvider>);
    expect(screen.getByTestId("t").textContent).toBe("light");
  });
});
