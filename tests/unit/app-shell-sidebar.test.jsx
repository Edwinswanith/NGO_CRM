import React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { AppShell } from "../../src/components/AppShell.jsx";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("desktop side panel", () => {
  it("hides and restores the side panel with accessible controls", () => {
    const storage = new Map();
    vi.stubGlobal("localStorage", {
      getItem: vi.fn((key) => storage.get(key) || null),
      setItem: vi.fn((key, value) => storage.set(key, value)),
    });

    render(
      <MemoryRouter>
        <AppShell
          currentUser={{ name: "Maya Patel", role: "programme_manager" }}
          personas={[]}
          onPersonaChange={() => {}}
        >
          <h1>Workspace</h1>
        </AppShell>
      </MemoryRouter>,
    );

    const hide = screen.getByRole("button", { name: "Hide side panel" });
    fireEvent.click(hide);

    expect(screen.getByTestId("app-shell")).toHaveClass(
      "app-shell--sidebar-collapsed",
    );
    expect(localStorage.setItem).toHaveBeenLastCalledWith(
      "connected-growth-sidebar-collapsed",
      "true",
    );

    fireEvent.click(screen.getByRole("button", { name: "Show side panel" }));
    expect(screen.getByTestId("app-shell")).not.toHaveClass(
      "app-shell--sidebar-collapsed",
    );
  });
});
