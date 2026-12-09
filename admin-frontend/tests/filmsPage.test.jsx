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

  it("keeps form input on save error, handles runtime conflict, and shows poster fallback", async () => {
    const model = {
      async request(path, options = {}) {
        const method = String(options.method || "GET").toUpperCase();
        if (path.endsWith("/staff/films") && method === "GET") {
          return [
            {
              id: 10,
              title: "Solaris",
              runtime_minutes: null,
              has_missing_runtime: true,
              description: "Station orbit",
              artwork_url: "/missing.png",
              version: 1,
            },
          ];
        }
        if (/\/films\/10$/.test(path) && method === "PUT") {
          const err = new Error("Conflict");
          err.status = 409;
          err.code = "SCREENING_RUNTIME_CONFLICT";
          throw err;
        }
        return [];
      },
    };

    renderWithSession({ user: { role: "administrator" } }, model);
    await screen.findByText(/Missing runtime/i);

    fireEvent.error(screen.getByAltText("Solaris poster"));
    expect(screen.getByAltText("Solaris poster").getAttribute("src")).toBe(
      "/poster-placeholder.svg",
    );

    fireEvent.click(screen.getByRole("button", { name: /Edit film/i }));
    const runtimeInput = screen.getByLabelText(/Runtime \(minutes\)/i);
    fireEvent.change(runtimeInput, { target: { value: "167" } });
    fireEvent.click(screen.getByRole("button", { name: /Save changes/i }));

    const conflictAlert = await screen.findByText(
      /active customer allocations|screening schedule/i,
    );
    expect(conflictAlert.getAttribute("role")).toBe("alert");
    expect(runtimeInput.value).toBe("167");
  });

  it("filters films by search and validates empty title", async () => {
    const model = {
      async request(path, options = {}) {
        const method = String(options.method || "GET").toUpperCase();
        if (path.endsWith("/staff/films") && method === "GET") {
          return [
            {
              id: 5,
              title: "Dune",
              runtime_minutes: 155,
              description: "Desert",
              artwork_url: null,
              version: 1,
            },
          ];
        }
        return [];
      },
    };

    renderWithSession({ user: { role: "administrator" } }, model);
    await screen.findByText("Dune");

    fireEvent.change(screen.getByLabelText(/Search films/i), {
      target: { value: "xyz" },
    });
    expect(screen.getByText(/No films match your search/i)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /Create film/i }));
    expect(await screen.findByText(/Film title is required/i)).toBeTruthy();
  });
});

it("keeps edit input and requires reload when the server does not confirm the save", async () => {
  const model = {
    async request(_path, options = {}) {
      if (options.method === "PUT") return { id: 1, title: "Unconfirmed" };
      return [{ id: 1, title: "Original", runtime_minutes: 90, version: 3 }];
    },
  };
  renderWithSession({ user: { role: "administrator" } }, model);
  await screen.findByText("Original");
  fireEvent.click(screen.getByRole("button", { name: /Edit film/i }));
  fireEvent.change(screen.getByLabelText(/Title/i), {
    target: { value: "My changes" },
  });
  fireEvent.click(screen.getByRole("button", { name: /Save changes/i }));
  await screen.findByText(/save could not be confirmed/i);
  expect(screen.queryByText(/Updated "My changes"/)).toBeNull();
  expect(screen.getByLabelText(/Title/i).value).toBe("My changes");
  expect(screen.getByRole("button", { name: /Save changes/i }).disabled).toBe(
    true,
  );
  fireEvent.click(screen.getByRole("button", { name: /Reload latest film/i }));
  await waitFor(() =>
    expect(screen.getByLabelText(/Title/i).value).toBe("Original"),
  );
  expect(screen.getByRole("button", { name: /Save changes/i }).disabled).toBe(
    false,
  );
});

it("uploads a poster without discarding unsaved film text", async () => {
  const path = "/api/media/posters/" + "a".repeat(64) + ".jpg";
  const model = {
    request: async (url, options = {}) => {
      if (options.method === "PUT") {
        expect(url).toBe("/staff/films/1/poster");
        expect(options.filmVersion).toBe(1);
        expect(options.binaryBody.type).toBe("image/png");
        return {
          id: 1,
          title: "Original",
          runtime_minutes: 90,
          version: 2,
          artwork_url: path,
        };
      }
      return [{ id: 1, title: "Original", runtime_minutes: 90, version: 1 }];
    },
  };
  renderWithSession({ user: { role: "administrator" } }, model);
  await screen.findByText("Original");
  fireEvent.click(screen.getByRole("button", { name: /Edit film/i }));
  fireEvent.change(screen.getByLabelText("Title"), {
    target: { value: "Unsaved title" },
  });
  fireEvent.change(screen.getByLabelText("Poster image"), {
    target: {
      files: [new File(["fixture"], "poster.png", { type: "image/png" })],
    },
  });
  fireEvent.click(screen.getByRole("button", { name: "Upload poster" }));
  await screen.findByText('Poster updated for "Original".');
  expect(screen.getByLabelText("Title").value).toBe("Unsaved title");
  expect(screen.getByAltText("Original poster").getAttribute("src")).toBe(path);
});
