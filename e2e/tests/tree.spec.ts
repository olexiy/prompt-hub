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

test("jump between prompts with the navigation tree, by mouse and keyboard (#46)", async ({
  page,
}, info) => {
  const errors = watchErrors(page);
  const handle = await signIn(page, user);
  const base = `/api/projects/${handle}/clips`;
  await api(page, "POST", "/api/projects", { slug: "clips", name: "Clips" });
  await api(page, "POST", "/api/projects", { slug: "letters", name: "Letters" });
  await api(page, "POST", `${base}/folders`, { slug: "rain", name: "Дождь" });
  const girl = { folder: ["rain"], slug: "girl", title: "Girl", body: "In the rain" };
  await api(page, "POST", `${base}/prompts`, girl);
  await api(page, "POST", `${base}/prompts`, { slug: "tram", title: "Tram", body: "Stop" });
  await page.goto(`/${handle}/clips/rain/girl`);

  const toggle = page.getByRole("button", { name: "Projects and prompts" });
  const tree = page.getByRole("tree", { name: "Projects and prompts" });
  const item = (name: string) => tree.getByRole("treeitem", { name, exact: true });
  await expect(tree).toBeHidden();
  await toggle.click();
  // The way to the open prompt is unfolded.
  await expect(item("Girl")).toHaveAttribute("aria-current", "true");
  await expect(item("Letters")).toHaveAttribute("aria-expanded", "false");
  await expectFitsScreen(page);

  await item("Tram").click();
  await expect(page).toHaveURL(/\/clips\/tram$/);
  await expect(page.getByRole("heading", { name: "Tram" })).toBeVisible();

  if (info.project.name === "phone") {
    // The drawer makes way for the page.
    await expect(tree).toBeHidden();
  } else {
    // It stays, also after a reload, and shows changes made elsewhere on the page.
    await page.reload();
    await expect(item("Tram")).toBeVisible();
    await api(page, "PATCH", `${base}/path/tram`, { title: "Streetcar" });
    await page.reload();
    await expect(item("Streetcar")).toBeVisible();
    await item("Streetcar").focus();
    // Only the way to the open prompt is unfolded after a reload, so the folder is closed.
    await page.keyboard.press("ArrowUp");
    await expect(item("Дождь")).toBeFocused();
    await page.keyboard.press("ArrowRight");
    await expect(item("Girl")).toBeVisible();
    await page.keyboard.press("ArrowDown");
    await expect(item("Girl")).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/clips\/rain\/girl$/);
    await toggle.click();
    await expect(tree).toBeHidden();
  }

  expect(errors).toEqual([]);
});
