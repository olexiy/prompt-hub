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

test("rename a prompt's URL; menus and breadcrumb show folder names (#91)", async ({ page }) => {
  const errors = watchErrors(page);
  const handle = await signIn(page, user);
  const base = `/api/projects/${handle}/clips`;
  await api(page, "POST", "/api/projects", { slug: "clips", name: "Clips" });
  await api(page, "POST", `${base}/folders`, { slug: "portrety", name: "Портреты" });
  await api(page, "POST", `${base}/folders`, { slug: "noch", name: "Ночь", parent: ["portrety"] });
  await api(page, "POST", `${base}/prompts`, {
    folder: ["portrety"],
    slug: "noir",
    title: "Noir",
    body: "Old text",
  });

  await page.goto(`/${handle}/clips/portrety/noir`);
  // Phones show one link up, wider screens the whole trail.
  await expect(page.getByRole("link", { name: "Портреты" })).toBeVisible();

  await page.getByRole("button", { name: "Move" }).click();
  await expect(page.getByText("Links to this prompt will change")).toBeVisible();
  await expect(page.getByRole("menuitemradio", { name: "Портреты / Ночь" })).toBeVisible();
  await expectFitsScreen(page);
  await page.keyboard.press("Escape");

  // The folder "noch" already has this address: refused, and the text is not saved either.
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  const slug = page.getByRole("textbox", { name: "URL slug" });
  await slug.fill("noch");
  await page.getByLabel("Prompt text").fill("New text");
  await expect(page.getByText("Existing links to this prompt will stop working.")).toBeVisible();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("already", { exact: false }).first()).toBeVisible();

  // Address and text change in one save.
  await slug.fill("noir-close-up");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/${handle}/clips/portrety/noir-close-up$`));
  await expect(page.getByTestId("prompt-preview")).toHaveText("New text");

  // The refused save is the one expected console error (409).
  expect(errors.filter((e) => !e.includes("409"))).toEqual([]);
});

test("signing in returns to the page it was asked for, never to another site (#91)", async ({
  page,
}) => {
  const handle = await signIn(page, user);
  await api(page, "POST", "/api/projects", { slug: "pub", name: "Shared" });
  await api(page, "PATCH", `/api/projects/${handle}/pub`, { visibility: "PUBLIC" });
  await page.context().clearCookies();

  const fillIn = async () => {
    await page.getByLabel("Email address").fill(user.email);
    await page.getByLabel("Password").fill(user.password);
    await page.getByRole("button", { name: "Sign in" }).click();
  };
  await page.goto(`/${handle}/pub`);
  await page.getByRole("link", { name: "Sign in" }).click();
  await fillIn();
  await expect(page).toHaveURL(new RegExp(`/${handle}/pub$`));
  await expect(page.getByRole("button", { name: "Settings" })).toBeVisible();

  await page.context().clearCookies();
  await page.goto(`/?next=${encodeURIComponent("//evil.example/a")}`);
  await fillIn();
  await expect(page.getByRole("link", { name: "Shared" })).toBeVisible();
  expect(new URL(page.url()).pathname).toBe("/");
});
