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

test("label versions and filter the history by a label (#102)", async ({ page }) => {
  const errors = watchErrors(page);
  const handle = await signIn(page, user);
  const base = `/api/projects/${handle}/clips`;
  await api(page, "POST", "/api/projects", { slug: "clips", name: "Clips" });
  await api(page, "POST", `${base}/prompts`, { slug: "girl", title: "Girl", body: "one" });
  await api(page, "POST", `${base}/versions/girl`, { body: "two" });
  await api(page, "POST", `${base}/versions/girl`, { body: "three" });
  await page.goto(`/${handle}/clips/girl`);
  await page.getByRole("button", { name: "History" }).click();
  const rows = page.getByTestId("version");
  await expect(rows).toHaveCount(3);

  await page.getByRole("button", { name: "Labels of v2" }).click();
  await page.getByRole("menuitemcheckbox", { name: "best" }).click();
  await expect(rows.nth(1).getByText("best", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Labels of v1" }).click();
  await page.getByRole("menuitem", { name: "New label" }).click();
  await page.getByLabel("Label name").fill("для клиента");
  await page.getByLabel("Colour").selectOption({ label: "Red" });
  await expectFitsScreen(page);
  await page.getByRole("button", { name: "Add label" }).click();
  await expect(rows.nth(2).getByText("для клиента")).toBeVisible();

  const filter = page.getByRole("group", { name: "Filter by label" });
  await filter.getByRole("button", { name: "best" }).click();
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText("v2");
  await expectFitsScreen(page);

  // Taking the last such label away ends the filter.
  await page.getByRole("button", { name: "Labels of v2" }).click();
  await page.getByRole("menuitemcheckbox", { name: "best" }).click();
  await expect(rows).toHaveCount(3);

  expect(errors).toEqual([]);
});
