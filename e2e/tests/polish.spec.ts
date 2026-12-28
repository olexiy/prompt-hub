import { expect, test } from "@playwright/test";
import { colorMode, expectFitsScreen } from "./layout";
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

test("project form, page header, folder delete question, skip link (#92)", async ({ page }) => {
  const errors = watchErrors(page);
  const handle = await signIn(page, user);

  // A project can be made public right away; private is the default.
  await page.getByRole("button", { name: "New project" }).first().click();
  await expect(page.getByRole("heading", { name: "New project" })).toBeVisible();
  await expect(page.getByRole("radio", { name: "Private" })).toBeChecked();
  await page.getByLabel(/^Name/).fill("Clips");
  await page.getByRole("radio", { name: "Public" }).check();
  await expectFitsScreen(page);
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Clips", level: 1 })).toBeVisible();
  await expect(page.getByRole("main").getByText("Public", { exact: true }).first()).toBeVisible();

  const base = `/api/projects/${handle}/clips`;
  await api(page, "POST", `${base}/folders`, { slug: "rain", name: "Rain" });
  await api(page, "POST", `${base}/folders`, { slug: "night", name: "Night", parent: ["rain"] });
  await api(page, "POST", `${base}/prompts`, {
    folder: ["rain", "night"],
    slug: "girl",
    title: "Girl",
    body: "In the rain",
  });
  await api(page, "POST", `${base}/versions/rain/night/girl`, { body: "In the snow" });

  // The first Tab stop jumps over the header.
  await page.goto(`/${handle}/clips/rain`);
  await expect(page.getByRole("heading", { name: "Rain", level: 1 })).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Skip to content" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("main")).toBeFocused();

  // Deleting a folder says what goes with it.
  await page.getByRole("button", { name: "Delete folder" }).click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toContainText("Subfolders: 1, prompts: 1, versions: 2.");
  await dialog.getByRole("button", { name: "Cancel" }).click();

  // The diff counts added and removed lines; a new meta field takes the focus.
  await page.goto(`/${handle}/clips/rain/night/girl`);
  await page.getByRole("button", { name: "Edit meta fields" }).click();
  await page.getByRole("button", { name: "Add field" }).click();
  await expect(page.getByLabel("Field name")).toBeFocused();
  await page.getByRole("button", { name: "History" }).click();
  await page.getByRole("button", { name: "Changes in v2" }).click();
  await expect(page.getByTestId("diff")).toContainText("+1 −1");

  expect(errors).toEqual([]);
});

test("a theme shows when it is picked and goes back when it is not saved (#92)", async ({
  page,
}) => {
  await signIn(page, user);
  await page.goto("/settings");
  await expect(page.getByText("It cannot be changed yet.")).toBeVisible();
  await page.getByRole("link", { name: "Appearance" }).click();
  await expect(page.getByRole("link", { name: "Appearance" })).toHaveAttribute(
    "aria-current",
    "true",
  );
  const before = await colorMode(page);
  await page.getByLabel("Dark").check();
  await expect.poll(() => colorMode(page)).toBe("dark");
  await page.getByRole("link", { name: "Prompt Hub home" }).click();
  await expect.poll(() => colorMode(page)).toBe(before);
});
