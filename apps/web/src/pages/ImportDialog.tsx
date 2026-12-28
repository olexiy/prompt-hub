import type { ProjectBundle } from "@prompt-hub/core";
import { UploadIcon } from "@primer/octicons-react";
import { Banner, Button, Dialog } from "@primer/react";
import { useRef, useState } from "react";
import { useI18n } from "../i18n";
import { readZipFile } from "./ImportProject";

/**
 * "Import project" (#90): says what a valid zip is, takes a picked or dropped file, and shows a
 * problem right here. A readable archive goes on to the preview (`ImportProject`).
 */
export function ImportDialog({
  onRead,
  onClose,
}: {
  onRead: (archive: { bundle: ProjectBundle; skipped: string[] }) => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const picker = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);

  async function read(file: File | undefined) {
    if (!file) return;
    const result = await readZipFile(file);
    if ("error" in result) setError(t(result.error, { name: file.name, detail: result.detail }));
    else onRead(result);
  }

  return (
    <Dialog title={t("zip.importTitle")} onClose={onClose}>
      <div className="ph-stack">
        <p className="ph-m0">{t("zip.what")}</p>
        {error && (
          <div role="alert">
            <Banner
              variant="critical"
              title={error}
              hideTitle
              description={error}
              layout="compact"
            />
          </div>
        )}
        <div
          className={`ph-drop${dragging ? " ph-dropping" : ""}`}
          data-testid="zip-drop"
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => {
            setDragging(false);
          }}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            void read(e.dataTransfer.files[0]);
          }}
        >
          <span className="ph-muted">{t("zip.drop")}</span>
          <input
            ref={picker}
            type="file"
            hidden
            accept=".zip,application/zip"
            aria-label={t("zip.pick")}
            onChange={(e) => {
              void read(e.target.files?.[0]);
              e.target.value = "";
            }}
          />
          <Button
            leadingVisual={UploadIcon}
            onClick={() => {
              picker.current?.click();
            }}
          >
            {t("zip.choose")}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
