import { expect, test } from "@playwright/test";
import { PORTS } from "./playwright.config";

test("alle vier Server liefern ihre Startseite", async ({ page }) => {
  for (const port of [PORTS.public, PORTS.admin, PORTS.waidcup, PORTS.helfer]) {
    const response = await page.goto(`http://127.0.0.1:${port}/`);
    expect(response?.status(), `Port ${port}`).toBe(200);
  }
});
