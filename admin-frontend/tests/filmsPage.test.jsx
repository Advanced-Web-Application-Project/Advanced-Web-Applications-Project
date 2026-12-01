import { describe, it, expect, afterEach } from "vitest";
import React from "react";
import {
  render,
  cleanup,
  screen,
  within,
  fireEvent,
  waitFor,
} from "@testing-library/react";
import { MemoryRouter } from "react-router";
import FilmsPage from "../src/pages/FilmsPage.jsx";
import { SessionContext } from "../src/features/session/SessionContext.js";

afterEach(() => {
  cleanup();
});

function createTestStore({ session, status = "authenticated", request }) {
  const snapshot = {
    status,
    session,
    user: session?.user ?? null,
    error: null,
    returnTo: null,
  };
  const listeners = new Set();

  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getSnapshot() {
      return snapshot;
    },
    request,
  };
}

function renderWithSession(session, model) {
  const store = createTestStore({
    session,
    request: model.request,
  });

  return render(
    <SessionContext.Provider value={store}>
      <MemoryRouter initialEntries={["/films"]}>
        <FilmsPage />
      </MemoryRouter>
    </SessionContext.Provider>,
  );
}

describe("FilmsPage", () => {
  it("denies access to non-administrator users", () => {
    const model = { request: async () => [] };
    renderWithSession({ user: { role: "cashier" } }, model);
    expect(screen.getByText(/Access denied/i)).toBeTruthy();
  });

  it("renders films, creates a film, and handles 409 conflict", async () => {
    const model = {
      async request(path, options = {}) {
        const normalizedPath = String(path || "");
        const method = String(options.method || "GET").toUpperCase();

        if (normalizedPath.endsWith("/staff/films") && method === "GET") {
          return [
            {
              id: 1,
              title: "Metropolis",
              runtime_minutes: 148,
              description: "Classic sci-fi",
              artwork_url: null,
              version: 1,
            },
          ];
        }

        if (normalizedPath.endsWith("/films") && method === "POST") {
          return {
            id: 2,
            title: "Blade Runner",
            runtime_minutes: 117,
            description: "Neo-noir",
            artwork_url: null,
            version: 1,
          };
        }

        if (/\/films\/1$/.test(normalizedPath) && method === "PUT") {
          const err = new Error("Conflict");
          err.status = 409;
          err.code = "STALE_FILM_EDIT";
          throw err;
        }

        return [];
      },
    };

    renderWithSession({ user: { role: "administrator" } }, model);

    await screen.findByText("Metropolis");

    fireEvent.change(screen.getByLabelText(/Title/i), {
      target: { value: "Blade Runner" },
    });
    fireEvent.change(screen.getByLabelText(/Runtime \(minutes\)/i), {
      target: { value: "117" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Create film/i }));

    await screen.findByText(/Created "Blade Runner"/i);

    const metropolisHeading = screen.getByRole("heading", {
      name: "Metropolis",
    });
    const metropolisCard = metropolisHeading.closest("li");
    expect(metropolisCard).toBeTruthy();
    fireEvent.click(
      within(metropolisCard).getByRole("button", { name: /Edit film/i }),
    );

    await screen.findByRole("heading", { name: /Edit: Metropolis/i });
    fireEvent.click(screen.getByRole("button", { name: /Save changes/i }));

    await waitFor(() => {
      const alert = screen.getByRole("alert");
      expect(alert.textContent).toMatch(
        /changed while you were editing|conflict|reload/i,
      );
      expect(
        screen.getByRole("button", { name: /Reload latest film/i }),
      ).toBeTruthy();
    });
  });
});
