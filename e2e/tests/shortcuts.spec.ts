import { expect, test } from "@playwright/test";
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

test("shortcuts act on the page, stay out of fields, and can be turned off (#105)", async ({
  page,
}) => {
  const errors = watchErrors(page);
  const handle = await signIn(page, user);
  const base = `/api/projects/${handle}/clips`;
  await api(page, "POST", "/api/projects", { slug: "clips", name: "Clips" });
  await api(page, "POST", `${base}/prompts`, { slug: "girl", title: "Girl", body: "In {{place}}" });
  await page.goto(`/${handle}/clips/girl`);
  await expect(page.getByRole("heading", { name: "Girl" })).toBeVisible();
  await page.evaluate(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: () => Promise.resolve() },
    });
  });

  // Letters typed into a field are only text.
  await page.getByLabel("place").fill("");
  await page.getByLabel("place").pressSequentially("echo");
  await expect(page.getByTestId("prompt-preview")).toHaveText("In echo");
  await page.getByLabel("place").blur();

  await page.keyboard.press("c");
  await expect(page.getByRole("button", { name: "Copied", exact: true })).toBeVisible();
  await page.keyboard.press("h");
  await expect(page.getByRole("button", { name: "History" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  // The E key on a Russian layout sends "у".
  await page.evaluate(() => {
    document.body.dispatchEvent(
      new KeyboardEvent("keydown", { key: "у", code: "KeyE", bubbles: true }),
    );
  });
  await expect(page.getByLabel("Prompt text")).toBeVisible();

  await page.keyboard.press("g");
  await page.keyboard.press("p");
  await expect(page).toHaveURL(/\/$/);

  // Help, and the switch.
  await page.keyboard.press("?");
  const help = page.getByRole("dialog", { name: "Keyboard shortcuts" });
  await expect(help.getByText("Copy the filled-in prompt")).toBeVisible();
  await help.getByLabel("Use keyboard shortcuts").uncheck();
  await page.keyboard.press("Escape");
  await expect(help).toBeHidden();
  await page.goto(`/${handle}/clips`);
  await expect(page.getByRole("link", { name: "Girl" })).toBeVisible();
  await page.keyboard.press("n");
  await expect(page.getByRole("heading", { name: /^New prompt in/ })).toBeHidden();

  // Still reachable from the menu, and back on.
  await page.getByRole("button", { name: "Account" }).click();
  await page.getByRole("menuitem", { name: "Keyboard shortcuts" }).click();
  await help.getByLabel("Use keyboard shortcuts").check();
  await page.keyboard.press("Escape");
  await expect(help).toBeHidden();
  await page.keyboard.press("n");
  await expect(page.getByRole("heading", { name: /^New prompt in/ })).toBeVisible();

  expect(errors).toEqual([]);
});
