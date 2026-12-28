import { expect, test } from "@playwright/test";
import { expectFitsScreen } from "./layout";
import { api, panelsLoaded, signIn, watchErrors } from "./session";
import { createUser, ownClientIp, type TestUser } from "./users";

let user: TestUser;
test.beforeEach(async ({ page }) => {
  user = await createUser();
  await ownClientIp(page);
});
test.afterEach(async () => {
  await user.remove();
});

test("save, copy and move are confirmed; a move can be undone (#90)", async ({ page }) => {
  const errors = watchErrors(page);
  const handle = await signIn(page, user);
  const base = `/api/projects/${handle}/clips`;
  await api(page, "POST", "/api/projects", { slug: "clips", name: "Clips" });
  await api(page, "POST", `${base}/folders`, { slug: "rain", name: "Rain" });
  await api(page, "POST", `${base}/prompts`, { slug: "girl", title: "Girl", body: "In the rain" });
  await page.goto(`/${handle}/clips/girl`);
  // The page has other status regions; the confirmations have their own container.
  const toasts = page.locator(".ph-toasts");

  // Saving goes back to the prompt page, and the confirmation is still there.
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(toasts.getByText("Saved", { exact: true })).toBeVisible();
  await expectFitsScreen(page);
  await toasts.getByRole("button", { name: "Dismiss message" }).click();
  await expect(toasts.getByText("Saved", { exact: true })).toBeHidden();

  // The clipboard is refused: the text is selected for a manual copy. Then it works, the old
  // message goes and the button says so for a moment.
  await page.evaluate(() => {
    let calls = 0;
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: () => (calls++ === 0 ? Promise.reject(new Error("blocked")) : Promise.resolve()),
      },
    });
  });
  await page.getByRole("button", { name: "Copy prompt" }).click();
  await expect(page.getByText("Could not copy.", { exact: false })).toBeVisible();
  expect(await page.evaluate(() => window.getSelection()?.toString())).toBe("In the rain");
  await page.getByRole("button", { name: "Copy prompt" }).click();
  await expect(page.getByRole("button", { name: "Copied", exact: true })).toBeVisible();
  await expect(page.getByText("Could not copy.", { exact: false })).toBeHidden();
  await expect(page.getByRole("button", { name: "Copy prompt" })).toBeVisible();

  // Move, then undo it from the confirmation.
  await panelsLoaded(page, "girl");
  await page.getByRole("button", { name: "Move" }).click();
  await page.getByRole("menuitemradio", { name: "Rain" }).click();
  await expect(page).toHaveURL(new RegExp(`/${handle}/clips/rain/girl$`));
  await expect(toasts.getByText("Moved to Rain")).toBeVisible();
  await panelsLoaded(page, "rain/girl");
  await toasts.getByRole("button", { name: "Undo" }).click();
  await expect(page).toHaveURL(new RegExp(`/${handle}/clips/girl$`));
  await expect(page.getByTestId("prompt-preview")).toHaveText("In the rain");

  expect(errors).toEqual([]);
});
