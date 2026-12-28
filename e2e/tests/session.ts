import { expect, type Page } from "@playwright/test";
import type { TestUser } from "./users";

/** Collects console errors and page errors; a spec expects the list to stay empty. */
export function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
  });
  page.on("pageerror", (err) => errors.push(err.message));
  return errors;
}

/** Signs a new user in through the form and returns the handle. */
export async function signIn(page: Page, user: TestUser): Promise<string> {
  await page.goto("/");
  await page.getByLabel("Email address").fill(user.email);
  await page.getByLabel("Password").fill(user.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { name: "No projects yet" })).toBeVisible();
  return page.evaluate(
    async () => ((await (await fetch("/api/me")).json()) as { handle: string }).handle,
  );
}

/** Sends JSON to our API from the page, as the signed-in user; fails on an error status. */
export async function api(page: Page, method: string, path: string, body?: unknown): Promise<void> {
  const status = await page.evaluate(
    async ([m, p, b]) =>
      (
        await fetch(p, {
          method: m,
          headers: { "content-type": "application/json" },
          ...(b === null ? {} : { body: b }),
        })
      ).status,
    [method, path, body === undefined ? null : JSON.stringify(body)] as const,
  );
  expect(status, `${method} ${path}`).toBeLessThan(300);
}
