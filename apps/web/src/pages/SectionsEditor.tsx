import {
  hasDuplicateNames,
  joinSections,
  MAX_SECTIONS,
  SECTION_NAME_MAX,
  type PromptSection,
} from "@prompt-hub/core";
import { ArrowDownIcon, ArrowUpIcon, PlusIcon, TrashIcon } from "@primer/octicons-react";
import { Button, FormControl, IconButton, Textarea, TextInput } from "@primer/react";
import { useI18n } from "../i18n";

/** The text of a prompt while it is edited: one text, or named sections that make it up. */
export interface PromptText {
  body: string;
  sections: PromptSection[] | null;
}

/** Text field(s) of a prompt (#99): one text, or named parts to add, rename, move and remove. */
export function SectionsEditor({
  value: { body, sections },
  onChange,
  rows,
  required = false,
}: {
  value: PromptText;
  onChange: (value: PromptText) => void;
  /** Height of the single text. */
  rows: number;
  required?: boolean;
}) {
  const { t } = useI18n();
  const set = (next: PromptSection[]) => {
    onChange({ body: joinSections(next), sections: next });
  };

  /** The first free "Section N", so a new part never repeats a name. */
  const newSection = (list: readonly PromptSection[]): PromptSection => {
    for (let n = list.length + 1; ; n++) {
      const added = { name: t("sections.defaultName", { n: String(n) }), body: "" };
      if (!hasDuplicateNames([...list, added])) return added;
    }
  };

  if (!sections) {
    return (
      <>
        <FormControl required={required}>
          <FormControl.Label>{t("form.body")}</FormControl.Label>
          <Textarea
            block
            className="ph-mono"
            rows={rows}
            value={body}
            onChange={(e) => {
              onChange({ body: e.target.value, sections: null });
            }}
          />
          <FormControl.Caption>{t("form.bodyHint")}</FormControl.Caption>
        </FormControl>
        <div>
          <Button
            size="small"
            onClick={() => {
              const first = { ...newSection([]), body };
              set([first, newSection([first])]);
            }}
          >
            {t("sections.split")}
          </Button>
        </div>
      </>
    );
  }

  const change = (i: number, part: Partial<PromptSection>) => {
    set(sections.map((s, k) => (k === i ? { ...s, ...part } : s)));
  };
  const move = (i: number, to: number) => {
    const next = [...sections];
    next.splice(to, 0, ...next.splice(i, 1));
    set(next);
  };
  return (
    <>
      <p className="ph-muted ph-small ph-m0">{t("form.bodyHint")}</p>
      {sections.map((s, i) => {
        const label = s.name.trim() || String(i + 1);
        const repeated = sections.some(
          (o, k) => k !== i && hasDuplicateNames([s, o]) && s.name.trim() !== "",
        );
        return (
          <fieldset key={i} className="ph-fieldset" data-testid="section">
            <legend className="ph-small">
              {t("sections.number", { n: String(i + 1), count: String(sections.length) })}
            </legend>
            <div className="ph-row">
              <div className="ph-grow">
                <TextInput
                  block
                  required
                  aria-label={t("sections.name")}
                  value={s.name}
                  maxLength={SECTION_NAME_MAX}
                  {...(repeated ? { validationStatus: "error" as const } : {})}
                  onChange={(e) => {
                    change(i, { name: e.target.value });
                  }}
                />
              </div>
              <IconButton
                variant="invisible"
                icon={ArrowUpIcon}
                aria-label={t("sections.up", { name: label })}
                disabled={i === 0}
                onClick={() => {
                  move(i, i - 1);
                }}
              />
              <IconButton
                variant="invisible"
                icon={ArrowDownIcon}
                aria-label={t("sections.down", { name: label })}
                disabled={i === sections.length - 1}
                onClick={() => {
                  move(i, i + 1);
                }}
              />
              <IconButton
                variant="invisible"
                icon={TrashIcon}
                aria-label={t("sections.remove", { name: label })}
                disabled={sections.length === 1}
                onClick={() => {
                  set(sections.filter((_, k) => k !== i));
                }}
              />
            </div>
            {repeated && (
              <p className="ph-warn ph-small ph-m0" role="note">
                {t("sections.repeated")}
              </p>
            )}
            <Textarea
              block
              className="ph-mono"
              rows={5}
              aria-label={t("sections.text", { name: label })}
              value={s.body}
              onChange={(e) => {
                change(i, { body: e.target.value });
              }}
            />
          </fieldset>
        );
      })}
      <div className="ph-row ph-wrap">
        <Button
          size="small"
          leadingVisual={PlusIcon}
          disabled={sections.length >= MAX_SECTIONS}
          onClick={() => {
            set([...sections, newSection(sections)]);
          }}
        >
          {t("sections.add")}
        </Button>
        <Button
          size="small"
          onClick={() => {
            onChange({ body, sections: null });
          }}
        >
          {t("sections.join")}
        </Button>
      </div>
    </>
  );
}
