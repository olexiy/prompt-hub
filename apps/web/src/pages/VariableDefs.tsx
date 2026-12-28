import { invalidPlaceholders, type VariableDef } from "@prompt-hub/core";
import { FormControl, Heading, TextInput } from "@primer/react";
import { useI18n } from "../i18n";

/** Definitions as the API takes them: empty defaults and descriptions are left out. */
export const filledDefs = (defs: readonly VariableDef[]): VariableDef[] =>
  defs.map((d) => ({
    name: d.name,
    ...(d.default ? { default: d.default } : {}),
    ...(d.description ? { description: d.description } : {}),
  }));

/** Default and description of every variable in the text; used by Edit and New prompt (#88). */
export function VariableDefs({
  defs,
  onChange,
}: {
  /** Already in step with the text (`syncDefinitions`). */
  defs: VariableDef[];
  onChange: (defs: VariableDef[]) => void;
}) {
  const { t } = useI18n();

  function set(name: string, field: "default" | "description", value: string) {
    onChange(defs.map((d) => (d.name === name ? { ...d, [field]: value } : d)));
  }

  return (
    <>
      <Heading as="h2" className="ph-h2">
        {t("prompt.variables")}
      </Heading>
      {defs.length === 0 && <p className="ph-muted ph-m0">{t("prompt.noVariables")}</p>}
      {defs.map((d) => (
        <fieldset key={d.name} className="ph-fieldset">
          <legend className="ph-mono">{d.name}</legend>
          <FormControl>
            <FormControl.Label>{t("prompt.defaultLabel")}</FormControl.Label>
            <TextInput
              block
              value={d.default ?? ""}
              maxLength={10_000}
              onChange={(e) => {
                set(d.name, "default", e.target.value);
              }}
            />
          </FormControl>
          <FormControl>
            <FormControl.Label>{t("prompt.descriptionLabel")}</FormControl.Label>
            <TextInput
              block
              value={d.description ?? ""}
              maxLength={500}
              onChange={(e) => {
                set(d.name, "description", e.target.value);
              }}
            />
          </FormControl>
        </fieldset>
      ))}
    </>
  );
}

/** Warns about `{{…}}` that will stay plain text because the name is not allowed (#88). */
export function PlaceholderWarning({ body }: { body: string }) {
  const { t } = useI18n();
  const invalid = invalidPlaceholders(body);
  return (
    // Always in the page, so screen readers announce the text when it appears.
    <div role="status">
      {invalid.length > 0 && (
        <p className="ph-warn ph-m0">
          {t("form.invalidPlaceholders", { list: invalid.slice(0, 5).join(", ") })}
        </p>
      )}
    </div>
  );
}
