import { expect, test } from "@playwright/test";
import { expectFitsScreen } from "./layout";
import { api, signIn, watchErrors } from "./session";
import { createUser, ownClientIp, type TestUser } from "./users";

let user: TestUser;
test.beforeEach(async ({ context, page }) => {
  user = await createUser();
  await ownClientIp(page);
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
});
test.afterEach(async () => {
  await user.remove();
});

test("split a prompt into sections and copy one of them (#99)", async ({ page }) => {
  const errors = watchErrors(page);
  const handle = await signIn(page, user);
  const base = `/api/projects/${handle}/clips`;
  await api(page, "POST", "/api/projects", { slug: "clips", name: "Clips" });
  await api(page, "POST", `${base}/prompts`, {
    slug: "girl",
    title: "Girl",
    body: "A {{subject}} in the rain",
  });
  await page.goto(`/${handle}/clips/girl`);
  // One text: a single Copy button, as before.
  await expect(page.getByRole("button", { name: "Copy prompt" })).toBeVisible();

  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await page.getByRole("button", { name: "Split into sections" }).click();
  const parts = page.getByTestId("section");
  await expect(parts).toHaveCount(2);
  await parts.nth(0).getByLabel("Section name").fill("Positive");
  await parts.nth(1).getByLabel("Section name").fill("positive");
  await expect(parts.nth(1).getByRole("note")).toBeVisible();
  await parts.nth(1).getByLabel("Section name").fill("Negative");
  await page.getByLabel("Text of “Negative”").fill("blur, {{flaw}}");
  await page.getByRole("button", { name: "Add section" }).click();
  await parts.nth(2).getByLabel("Section name").fill("Camera");
  await page.getByLabel("Text of “Camera”").fill("85 mm");
  await page.getByRole("button", { name: "Move “Camera” up" }).click();
  await expect(parts.nth(1).getByLabel("Section name")).toHaveValue("Camera");
  await page.getByRole("button", { name: "Move “Camera” down" }).click();
  await expectFitsScreen(page);
  await page.getByRole("button", { name: "Save as new version" }).click();

  const negative = page.getByRole("region", { name: "Negative" });
  await expect(negative).toContainText("blur, {{flaw}}");
  await page.getByLabel("subject").fill("girl");
  await page.getByLabel("flaw").fill("noise");
  await expectFitsScreen(page);
  const copied = async () =>
    (await page.evaluate(() => navigator.clipboard.readText())).replaceAll("\r\n", "\n");
  await page.getByRole("button", { name: "Copy “Negative”" }).click();
  await expect(page.getByText("Copied to the clipboard")).toBeVisible();
  expect(await copied()).toBe("blur, noise");
  await page.getByRole("button", { name: "Copy all" }).click();
  await expect.poll(copied).toBe("A girl in the rain\n\nblur, noise\n\n85 mm");

  // Back to one text: nothing is lost.
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await page.getByRole("button", { name: "Join into one text" }).click();
  await expect(page.getByLabel("Prompt text")).toHaveValue(
    "A {{subject}} in the rain\n\nblur, {{flaw}}\n\n85 mm",
  );

  expect(errors).toEqual([]);
});
