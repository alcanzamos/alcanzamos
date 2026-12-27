import { defineConfig } from "@playwright/test";

// Las pruebas de extremo a extremo corren contra la app compilada (`vite build` + `vite preview`).
export default defineConfig({
  testDir: "e2e",
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  // En el pipeline, máximo 4 navegadores a la vez: el agente corre en el portátil del dueño y puede quedarse sin memoria.
  workers: process.env.CI ? 4 : undefined,
  reporter: "list",
  use: { baseURL: "http://127.0.0.1:4173" },
  projects: [{ name: "chromium", use: { browserName: "chromium" } }],
  webServer: {
    command:
      "npm run build && npm run preview -- --host 127.0.0.1 --port 4173 --strictPort",
    url: "http://127.0.0.1:4173",
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
