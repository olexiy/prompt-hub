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

test("write, change and delete a note on a prompt (#106)", async ({ page }) => {
  const errors = watchErrors(page);
  const handle = await signIn(page, user);
  const base = `/api/projects/${handle}/clips`;
  await api(page, "POST", "/api/projects", { slug: "clips", name: "Clips" });
  await api(page, "POST", `${base}/prompts`, { slug: "girl", title: "Girl", body: "In the rain" });
  await page.goto(`/${handle}/clips/girl`);

  const box = page.getByRole("region", { name: "Notes" });
  const notes = box.getByRole("listitem");
  await box.getByLabel("New note").fill("Seed 42\n<b>good</b>");
  await box.getByLabel("About v1").check();
  await box.getByRole("button", { name: "Add note" }).click();
  await expect(notes).toHaveCount(1);
  await expect(notes).toContainText("<b>good</b>");
  await expect(notes).toContainText("· v1");
  await expect(box.getByLabel("New note")).toHaveValue("");
  await expectFitsScreen(page);

  await notes.getByRole("button", { name: "Edit note" }).click();
  await box.getByRole("textbox", { name: "Edit note" }).fill("Seed 43");
  await box.getByRole("button", { name: "Save", exact: true }).click();
  await expect(notes).toContainText("Seed 43");
  await expect(notes).toContainText("edited");
  await page.reload();
  await expect(notes).toContainText("Seed 43");

  await notes.getByRole("button", { name: "Delete note" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Delete" }).click();
  await expect(notes).toHaveCount(0);

  expect(errors).toEqual([]);
});
