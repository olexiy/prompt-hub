import { expect, test } from "@playwright/test";
import { expectFitsScreen } from "./layout";
import { createUser, ownClientIp, type TestUser } from "./users";

let user: TestUser;
test.beforeEach(async ({ page }) => {
  user = await createUser();
  await ownClientIp(page);
});
test.afterEach(async () => {
  await user.remove();
});

test("create an API token, use it from a script, revoke it (#84)", async ({ page, playwright }) => {
  const errors: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
  });
  page.on("pageerror", (err) => errors.push(err.message));

  await page.goto("/");
  await page.getByLabel("Email address").fill(user.email);
  await page.getByLabel("Password").fill(user.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { name: "No projects yet" })).toBeVisible();
  const handle = await page.evaluate(async () => {
    const me = (await (await fetch("/api/me")).json()) as { handle: string };
    await fetch("/api/projects", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ slug: "comfy", name: "Comfy" }),
    });
    return me.handle;
  });

  await page.goto("/settings");
  await expect(page.getByText("No tokens yet.")).toBeVisible();
  await page.getByRole("button", { name: "New token" }).click();
  const form = page.getByRole("form", { name: "New token" });
  await form.getByLabel(/^Token name/).fill("ComfyUI agent");
  await expect(form.getByLabel("Add prompts and new versions")).toBeChecked();
  await expect(form.getByLabel("Read projects and prompts")).not.toBeChecked();
  await form.getByLabel(/^Your password/).fill(user.password);
  await expectFitsScreen(page);
  await form.getByRole("button", { name: "Create token" }).click();

  const value = page.getByLabel("New token value");
  await expect(value).toHaveValue(/^phub_[\w-]{43}$/);
  const token = await value.inputValue();
  await expectFitsScreen(page);

  // A script: its own client without the browser's cookies.
  const script = await playwright.request.newContext({
    extraHTTPHeaders: { authorization: `Bearer ${token}` },
  });
  const url = `${new URL(page.url()).origin}/api/projects/${handle}/comfy/prompts`;
  const made = await script.post(url, { data: { slug: "render", title: "Render", body: "Hi" } });
  expect(made.status()).toBe(201);

  // The value is gone after a reload; the entry shows that it was used.
  await page.reload();
  const list = page.getByRole("list", { name: "API tokens" });
  await expect(list).toContainText("ComfyUI agent");
  await expect(list).toContainText("Last used");
  await expect(value).toHaveCount(0);

  await list.getByRole("button", { name: "Revoke: ComfyUI agent" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Revoke" }).click();
  await expect(page.getByText("No tokens yet.")).toBeVisible();
  const late = await script.post(url, { data: { slug: "late", title: "Late", body: "Hi" } });
  expect(late.status()).toBe(401);
  await script.dispose();

  await page.goto(`/${handle}/comfy/render`);
  await expect(page.getByRole("heading", { name: "Render" })).toBeVisible();
  expect(errors).toEqual([]);
});
