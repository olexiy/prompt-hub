import { acceptsValue, type VariableDef } from "@prompt-hub/core";
import { FormControl, Select, TextInput } from "@primer/react";
import { useI18n } from "../i18n";

/** One variable in the fill form (#101): text, a choice list or a number. */
export function VariableInput({
  def,
  value,
  onChange,
}: {
  def: VariableDef;
  value: string;
  onChange: (value: string) => void;
}) {
  const { t } = useI18n();
  const wrong = value !== "" && !acceptsValue(def, value);
  const range = [
    def.min === undefined ? "" : t("vars.from", { n: String(def.min) }),
    def.max === undefined ? "" : t("vars.to", { n: String(def.max) }),
  ];
  const hints = [
    def.default && def.type !== "select" ? t("prompt.default", { value: def.default }) : "",
    ...range,
    def.description ?? "",
  ].filter(Boolean);
  return (
    <FormControl>
      <FormControl.Label>
        <span className="ph-mono">{def.name}</span>
      </FormControl.Label>
      {def.type === "select" ? (
        <Select
          block
          value={value}
          onChange={(e) => {
            onChange(e.target.value);
          }}
        >
          <Select.Option value="">
            {def.default ? t("prompt.default", { value: def.default }) : t("vars.choose")}
          </Select.Option>
          {/* A saved set can hold an option that has been removed since. */}
          {wrong && <Select.Option value={value}>{value}</Select.Option>}
          {(def.options ?? []).map((o) => (
            <Select.Option key={o} value={o}>
              {o}
            </Select.Option>
          ))}
        </Select>
      ) : (
        <TextInput
          block
          type={def.type === "number" ? "number" : "text"}
          {...(def.type === "number" ? { step: "any", min: def.min, max: def.max } : {})}
          value={value}
          placeholder={def.default ?? ""}
          onChange={(e) => {
            onChange(e.target.value);
          }}
        />
      )}
      {hints.length > 0 && <FormControl.Caption>{hints.join(" · ")}</FormControl.Caption>}
      {wrong && (
        <FormControl.Validation variant="error">
          {t(def.type === "select" ? "vars.notAnOption" : "vars.notInRange")}
        </FormControl.Validation>
      )}
    </FormControl>
  );
}
