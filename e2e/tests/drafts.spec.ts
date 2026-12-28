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

test("an unsaved edit survives a reload and is cleared by saving (#103)", async ({ page }) => {
  const errors = watchErrors(page);
  const handle = await signIn(page, user);
  const base = `/api/projects/${handle}/clips`;
  await api(page, "POST", "/api/projects", { slug: "clips", name: "Clips" });
  await api(page, "POST", `${base}/prompts`, { slug: "girl", title: "Girl", body: "In the rain" });
  await page.goto(`/${handle}/clips/girl`);

  const edit = page.getByRole("button", { name: "Edit", exact: true });
  const text = page.getByLabel("Prompt text");
  const restore = page.getByRole("button", { name: "Restore draft" });
  const drafts = () =>
    page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("ph:draft:")).length);

  // Opening the editor alone leaves no draft.
  await edit.click();
  await expect(text).toHaveValue("In the rain");
  expect(await drafts()).toBe(0);
  await text.fill("In the {{weather}} at night");
  await page.reload();
  await expect(page.getByTestId("prompt-preview")).toHaveText("In the rain");
  await expect(restore).toBeVisible();
  await expectFitsScreen(page);

  // Restored, and still kept when the tab goes away again.
  await restore.click();
  await expect(text).toHaveValue("In the {{weather}} at night");
  await page.reload();
  await restore.click();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByTestId("prompt-preview")).toHaveText("In the {{weather}} at night");
  expect(await drafts()).toBe(0);
  await page.reload();
  await expect(page.getByTestId("prompt-preview")).toBeVisible();
  await expect(restore).toBeHidden();

  // Discarding, in the cancel question or in the offer, removes it.
  await edit.click();
  await text.fill("Never mind");
  await page.getByRole("button", { name: "Cancel" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Discard" }).click();
  expect(await drafts()).toBe(0);

  expect(errors).toEqual([]);

  // Signing out leaves nothing behind for the next person at this computer.
  await edit.click();
  await text.fill("Private thought");
  expect(await drafts()).toBe(1);
  await page.getByRole("button", { name: "Account" }).click();
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await expect(page.getByRole("main").getByRole("link", { name: "Sign in" })).toBeVisible();
  expect(await drafts()).toBe(0);
  // The private project now answers "not found", which the browser logs; nothing else may fail.
  expect(errors.filter((e) => !e.includes("404"))).toEqual([]);
});
