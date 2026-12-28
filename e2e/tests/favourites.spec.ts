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

test("starred and recently copied prompts are on the dashboard (#104)", async ({ page }) => {
  const errors = watchErrors(page);
  const handle = await signIn(page, user);
  const base = `/api/projects/${handle}/clips`;
  await api(page, "POST", "/api/projects", { slug: "clips", name: "Clips" });
  await api(page, "POST", `${base}/prompts`, { slug: "girl", title: "Girl", body: "In the rain" });
  await api(page, "POST", `${base}/prompts`, { slug: "tram", title: "Tram", body: "At night" });

  await page.goto(`/${handle}/clips/girl`);
  const star = page.getByRole("button", { name: "Favourite" });
  await expect(star).toHaveAttribute("aria-pressed", "false");
  const saved = page.waitForResponse((r) => r.url().includes("/mark/"));
  await star.click();
  await expect(star).toHaveAttribute("aria-pressed", "true");
  expect((await saved).status()).toBe(204);
  await page.reload();
  await expect(star).toHaveAttribute("aria-pressed", "true");

  await page.goto(`/${handle}/clips/tram`);
  await page.evaluate(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: () => Promise.resolve() },
    });
  });
  const copied = page.waitForResponse((r) => r.url().includes("/mark/"));
  await page.getByRole("button", { name: "Copy prompt" }).click();
  expect((await copied).status()).toBe(204);

  await page.goto("/");
  const favourites = page.getByRole("region", { name: "Favourites" });
  const prompts = page.getByRole("region", { name: "Prompts" });
  await expect(favourites.getByRole("link")).toHaveText(["Girl"]);
  await expect(prompts.getByRole("link")).toHaveText(["Tram", "Girl"]);
  await prompts.getByLabel("Order of the prompts").selectOption({ label: "Recently copied" });
  await expect(prompts.getByRole("link")).toHaveText(["Tram"]);
  await expectFitsScreen(page);
  await favourites.getByRole("link", { name: "Girl" }).click();
  await expect(page).toHaveURL(new RegExp(`/${handle}/clips/girl$`));

  expect(errors).toEqual([]);
});
