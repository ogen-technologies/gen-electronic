export async function openExamples(page) {
  await page
    .getByRole("button", { name: "Nouveau projet", exact: true })
    .click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Depuis un exemple", exact: true })
    .click();
}
