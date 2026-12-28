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

test("choice lists, numbers and saved value sets (#101)", async ({ page }) => {
  const errors = watchErrors(page);
  const handle = await signIn(page, user);
  await api(page, "POST", "/api/projects", { slug: "clips", name: "Clips" });
  await api(page, "POST", `/api/projects/${handle}/clips/prompts`, {
    slug: "girl",
    title: "Girl",
    body: "{{who}}, {{lens}}, {{age}}",
  });
  await page.goto(`/${handle}/clips/girl`);

  await page.getByRole("button", { name: "Edit", exact: true }).click();
  const lens = page.getByRole("group", { name: "lens" });
  await lens.getByLabel("Type").selectOption("select");
  await expect(lens.getByText("Add at least one option.")).toBeVisible();
  await lens.getByLabel("Options").fill("35 mm\n85 mm\n");
  await expect(lens.getByText("Add at least one option.")).toBeHidden();
  const age = page.getByRole("group", { name: "age" });
  await age.getByLabel("Type").selectOption("number");
  await age.getByLabel("Minimum").fill("18");
  await age.getByLabel("Default").fill("7");
  await expect(age.getByText("The default does not fit the type.")).toBeVisible();
  await age.getByLabel("Default").fill("25");
  await expectFitsScreen(page);
  await page.getByRole("button", { name: "Save", exact: true }).click();

  // The list offers its options only; a number out of range is not inserted.
  const preview = page.getByTestId("prompt-preview");
  await expect(page.getByLabel("lens", { exact: true }).getByRole("option")).toHaveText([
    "Choose…",
    "35 mm",
    "85 mm",
  ]);
  await page.getByLabel("who", { exact: true }).fill("Maren");
  await page.getByLabel("lens", { exact: true }).selectOption("85 mm");
  await page.getByLabel("age", { exact: true }).fill("12");
  await expect(preview).toHaveText("Maren, 85 mm, {{age}}");
  await expect(page.getByText("These values do not fit")).toBeVisible();
  await page.getByLabel("age", { exact: true }).fill("30");
  await expect(preview).toHaveText("Maren, 85 mm, 30");

  // A saved set brings all values back.
  const sets = page.getByRole("region", { name: "Value sets" });
  await sets.getByRole("button", { name: "Save these values" }).click();
  await sets.getByLabel("Name of the set").fill("Studio");
  await sets.getByRole("button", { name: "Save", exact: true }).click();
  await expect(sets.getByRole("listitem")).toHaveCount(1);
  await expectFitsScreen(page);
  await page.reload();
  await expect(preview).toHaveText("{{who}}, {{lens}}, 25");
  await sets.getByRole("button", { name: "Fill in “Studio”" }).click();
  await expect(preview).toHaveText("Maren, 85 mm, 30");

  await sets.getByRole("button", { name: "Rename “Studio”" }).click();
  await sets.getByLabel("Name of the set").fill("Atelier");
  await sets.getByRole("button", { name: "Save", exact: true }).click();
  await sets.getByRole("button", { name: "Delete “Atelier”" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Delete" }).click();
  await expect(sets.getByRole("listitem")).toHaveCount(0);

  expect(errors).toEqual([]);
});
