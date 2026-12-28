import {
  cleanDefinition,
  invalidPlaceholders,
  VARIABLE_TYPES,
  variableProblem,
  type VariableDef,
} from "@prompt-hub/core";
import { FormControl, Heading, Select, Textarea, TextInput } from "@primer/react";
import { useI18n } from "../i18n";

/** Definitions as the API takes them: empty fields and those of another type are left out. */
export const filledDefs = (defs: readonly VariableDef[]): VariableDef[] =>
  defs.map(cleanDefinition);

/** Type, default and description of every variable; used by Edit and New prompt (#88, #101). */
export function VariableDefs({
  defs,
  onChange,
}: {
  /** Already in step with the text (`syncDefinitions`). */
  defs: VariableDef[];
  onChange: (defs: VariableDef[]) => void;
}) {
  const { t } = useI18n();

  return (
    <>
      <Heading as="h2" className="ph-h2">
        {t("prompt.variables")}
      </Heading>
      {defs.length === 0 && <p className="ph-muted ph-m0">{t("prompt.noVariables")}</p>}
      {defs.map((d) => (
        <VariableFields
          key={d.name}
          def={d}
          onChange={(change) => {
            onChange(defs.map((o) => (o.name === d.name ? { ...o, ...change } : o)));
          }}
        />
      ))}
    </>
  );
}

function VariableFields({
  def: d,
  onChange,
}: {
  def: VariableDef;
  onChange: (change: Partial<VariableDef>) => void;
}) {
  const { t } = useI18n();
  const type = d.type ?? "text";
  const problem = variableProblem(cleanDefinition(d));
  const limit = (field: "min" | "max") => (
    <FormControl>
      <FormControl.Label>{t(field === "min" ? "vars.min" : "vars.max")}</FormControl.Label>
      <TextInput
        block
        type="number"
        step="any"
        value={d[field] ?? ""}
        onChange={(e) => {
          onChange({ [field]: e.target.value === "" ? undefined : Number(e.target.value) });
        }}
      />
    </FormControl>
  );

  return (
    <fieldset className="ph-fieldset">
      <legend className="ph-mono">{d.name}</legend>
      <FormControl>
        <FormControl.Label>{t("vars.type")}</FormControl.Label>
        <Select
          block
          value={type}
          onChange={(e) => {
            onChange({ type: VARIABLE_TYPES.find((v) => v === e.target.value) });
          }}
        >
          {VARIABLE_TYPES.map((v) => (
            <Select.Option key={v} value={v}>
              {t(`vars.type.${v}`)}
            </Select.Option>
          ))}
        </Select>
      </FormControl>
      {type === "select" && (
        <FormControl>
          <FormControl.Label>{t("vars.options")}</FormControl.Label>
          <Textarea
            block
            rows={4}
            value={(d.options ?? []).join("\n")}
            onChange={(e) => {
              onChange({ options: e.target.value === "" ? [] : e.target.value.split("\n") });
            }}
          />
          <FormControl.Caption>{t("vars.optionsHint")}</FormControl.Caption>
        </FormControl>
      )}
      {type === "number" && (
        <div className="ph-two">
          {limit("min")}
          {limit("max")}
        </div>
      )}
      <FormControl>
        <FormControl.Label>{t("prompt.defaultLabel")}</FormControl.Label>
        <TextInput
          block
          value={d.default ?? ""}
          maxLength={10_000}
          onChange={(e) => {
            onChange({ default: e.target.value });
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
            onChange({ description: e.target.value });
          }}
        />
      </FormControl>
      <div role="status">
        {problem && <p className="ph-warn ph-m0">{t(`vars.problem.${problem}`)}</p>}
      </div>
    </fieldset>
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
