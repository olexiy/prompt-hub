import { expect, test } from "@playwright/test";
import { expectFitsScreen } from "./layout";
import { api, signIn, watchErrors } from "./session";
import { createUser, ownClientIp, type TestUser } from "./users";

let user: TestUser;
test.beforeEach(async ({ page }) => {
  user = await createUser();
  await ownClientIp(page);
});
test.afterEach(async () => {
  await user.remove();
});

test("new prompt with variable defaults; invalid placeholders are flagged (#88)", async ({
  page,
}) => {
  const errors = watchErrors(page);
  const handle = await signIn(page, user);
  await api(page, "POST", "/api/projects", { slug: "p", name: "P" });
  await page.goto(`/${handle}/p`);

  await page.getByRole("button", { name: "New prompt" }).click();
  await page.getByLabel(/^Title/).fill("Letter");
  const text = page.getByLabel(/^Prompt text/);
  await text.fill("Dear {{first name}}, about {{тема}}.");
  await expect(page.getByText("These stay plain text: {{first name}}.")).toBeVisible();
  await text.fill("Dear {{name}}, about {{тема}}.");
  await expect(page.getByText("These stay plain text")).toHaveCount(0);

  const topic = page.getByRole("group", { name: "тема" });
  await topic.getByLabel("Default").fill("Urlaub");
  await topic.getByLabel("Description").fill("what it is about");
  await expectFitsScreen(page);
  await page.getByRole("button", { name: "Create", exact: true }).click();

  await expect(page.getByRole("heading", { name: "Letter" })).toBeVisible();
  await expect(page.getByTestId("prompt-preview")).toContainText("about Urlaub.");
  await expect(page.getByText("Default: Urlaub · what it is about")).toBeVisible();
  expect(errors).toEqual([]);
});
