import {
  LABEL_COLORS,
  LABEL_NAME_MAX,
  MAX_LABELS,
  type VersionLabel,
  type VersionSummary,
} from "@prompt-hub/core";
import { PlusIcon, TagIcon } from "@primer/octicons-react";
import {
  ActionList,
  ActionMenu,
  Button,
  FormControl,
  Label,
  Select,
  TextInput,
} from "@primer/react";
import { useState } from "react";
import { useI18n } from "../i18n";

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** The labels of all versions, each name once, in the order of first use. */
export function labelsInUse(versions: readonly VersionSummary[]): VersionLabel[] {
  const found: VersionLabel[] = [];
  for (const label of versions.flatMap((v) => v.labels)) {
    if (!found.some((f) => same(f.name, label.name))) found.push(label);
  }
  return found;
}

/** Labels of one version in the history (#102), with a menu to set them. */
export function VersionLabels({
  version,
  known,
  onChange,
}: {
  version: VersionSummary;
  /** Labels used on any version of the prompt. */
  known: VersionLabel[];
  onChange: (labels: VersionLabel[]) => void;
}) {
  const { t } = useI18n();
  const [adding, setAdding] = useState<VersionLabel | null>(null);
  const suggested: VersionLabel[] = [
    { name: t("labels.best"), color: "done" },
    { name: t("labels.final"), color: "accent" },
  ];
  const choices = [...known, ...suggested.filter((s) => !known.some((k) => same(k.name, s.name)))];
  const full = version.labels.length >= MAX_LABELS;
  const n = String(version.number);

  return (
    <div className="ph-labels">
      {version.labels.map((l) => (
        <Label key={l.name} variant={l.color}>
          {l.name}
        </Label>
      ))}
      <ActionMenu>
        <ActionMenu.Button
          size="small"
          variant="invisible"
          leadingVisual={TagIcon}
          aria-label={t("labels.edit", { n })}
        >
          {t("labels.title")}
        </ActionMenu.Button>
        <ActionMenu.Overlay>
          <ActionList>
            <ActionList.Group selectionVariant="multiple">
              {choices.map((l) => {
                const on = version.labels.some((x) => same(x.name, l.name));
                return (
                  <ActionList.Item
                    key={l.name}
                    selected={on}
                    disabled={full && !on}
                    onSelect={() => {
                      onChange(
                        on
                          ? version.labels.filter((x) => !same(x.name, l.name))
                          : [...version.labels, l],
                      );
                    }}
                  >
                    {l.name}
                  </ActionList.Item>
                );
              })}
            </ActionList.Group>
            <ActionList.Divider />
            <ActionList.Item
              disabled={full}
              onSelect={() => {
                setAdding({ name: "", color: "attention" });
              }}
            >
              <ActionList.LeadingVisual>
                <PlusIcon />
              </ActionList.LeadingVisual>
              {t("labels.new")}
            </ActionList.Item>
          </ActionList>
        </ActionMenu.Overlay>
      </ActionMenu>
      {adding && (
        <form
          className="ph-label-form"
          aria-label={t("labels.new")}
          onSubmit={(e) => {
            e.preventDefault();
            onChange([
              ...version.labels.filter((x) => !same(x.name, adding.name.trim())),
              { ...adding, name: adding.name.trim() },
            ]);
            setAdding(null);
          }}
        >
          <FormControl>
            <FormControl.Label>{t("labels.name")}</FormControl.Label>
            <TextInput
              autoFocus
              value={adding.name}
              maxLength={LABEL_NAME_MAX}
              onChange={(e) => {
                setAdding({ ...adding, name: e.target.value });
              }}
            />
          </FormControl>
          <FormControl>
            <FormControl.Label>{t("labels.color")}</FormControl.Label>
            <Select
              value={adding.color}
              onChange={(e) => {
                const color = LABEL_COLORS.find((c) => c === e.target.value);
                if (color) setAdding({ ...adding, color });
              }}
            >
              {LABEL_COLORS.map((c) => (
                <Select.Option key={c} value={c}>
                  {t(`labels.color.${c}`)}
                </Select.Option>
              ))}
            </Select>
          </FormControl>
          <Button type="submit" disabled={adding.name.trim() === ""}>
            {t("labels.add")}
          </Button>
          <Button
            onClick={() => {
              setAdding(null);
            }}
          >
            {t("form.cancel")}
          </Button>
        </form>
      )}
    </div>
  );
}
