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

test("start a prompt from a built-in template and from an own one (#100)", async ({ page }) => {
  const errors = watchErrors(page);
  const handle = await signIn(page, user);
  await api(page, "POST", "/api/projects", { slug: "clips", name: "Clips" });
  await page.goto(`/${handle}/clips`);

  await page.getByRole("button", { name: "New prompt" }).click();
  await page.getByLabel(/^Title/).fill("Portrait");
  await page.getByLabel("Start from").selectOption({ label: "SD/Flux image" });
  await expect(page.getByLabel("Text of “Positive”")).toHaveValue(/\{\{subject\}\}/);
  await expectFitsScreen(page);
  await page.getByLabel("Text of “Negative”").fill("blur");
  // Another template would replace the edit, so it asks first.
  await page.getByLabel("Start from").selectOption({ label: "Coding agent task" });
  await page.getByRole("alertdialog").getByRole("button", { name: "Keep editing" }).click();
  await expect(page.getByLabel("Start from")).toHaveValue("image");
  await page.getByRole("button", { name: "Create" }).click();

  await expect(page).toHaveURL(/\/clips\/portrait$/);
  await expect(page.getByRole("region", { name: "Negative" })).toContainText("blur");
  await expect(page.getByText("1024x1024")).toBeVisible();
  await expect(page.getByRole("link", { name: "image", exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Save as template" }).click();
  await page.getByLabel("Template name").fill("My portrait");
  await expectFitsScreen(page);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByLabel("Template name")).toBeHidden();

  await page.goto(`/${handle}/clips`);
  await page.getByRole("button", { name: "New prompt" }).click();
  await page.getByLabel("Start from").selectOption({ label: "My portrait" });
  await expect(page.getByLabel("Text of “Negative”")).toHaveValue("blur");
  await page.getByRole("button", { name: "Delete template" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Delete" }).click();
  await expect(page.getByLabel("Start from")).toHaveValue("");
  await expect(page.getByLabel("Start from")).not.toContainText("My portrait");

  expect(errors).toEqual([]);
});
