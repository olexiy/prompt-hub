import {
  MAX_TOKENS,
  TOKEN_DAYS,
  TOKEN_SCOPES,
  type ProjectSummary,
  type TokenCreate,
  type TokenCreated,
  type TokenScope,
  type TokenSummary,
} from "@prompt-hub/core";
import {
  Banner,
  Button,
  Checkbox,
  CheckboxGroup,
  FormControl,
  Heading,
  Label,
  Select,
  TextInput,
  useConfirm,
} from "@primer/react";
import { useEffect, useState } from "react";
import { ApiError, del, get, post } from "../api";
import { useI18n } from "../i18n";

const SCOPE_TEXT = {
  read: "tokens.scopeRead",
  "write:prompts": "tokens.scopeWrite",
} as const satisfies Record<TokenScope, string>;

/**
 * Personal API tokens (#84): list, create, revoke. A new token is shown once, right after it was
 * created, and is kept in this component's state only.
 */
export function ApiTokens() {
  const { t, locale } = useI18n();
  const confirm = useConfirm();
  const [tokens, setTokens] = useState<TokenSummary[] | null>(null);
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [creating, setCreating] = useState(false);
  const [created, setCreated] = useState<TokenCreated | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [now] = useState(() => Date.now());
  const date = new Intl.DateTimeFormat(locale, { dateStyle: "medium" });
  const message = (err: unknown) => (err instanceof ApiError ? err.message : t("error.generic"));

  useEffect(() => {
    let current = true;
    Promise.all([
      get<{ tokens: TokenSummary[] }>("/api/tokens"),
      get<{ projects: ProjectSummary[] }>("/api/projects"),
    ]).then(
      ([a, b]) => {
        if (!current) return;
        setTokens(a.tokens);
        setProjects(b.projects);
      },
      (err: unknown) => {
        if (current) setError(err instanceof ApiError ? err.message : t("error.generic"));
      },
    );
    return () => {
      current = false;
    };
  }, [t]);

  async function revoke(token: TokenSummary) {
    const ok = await confirm({
      title: t("tokens.revokeTitle"),
      content: t("tokens.revokeText", { name: token.name }),
      confirmButtonContent: t("tokens.revoke"),
      cancelButtonContent: t("item.cancel"),
      confirmButtonType: "danger",
    });
    if (!ok) return;
    try {
      await del(`/api/tokens/${token.id}`);
      setTokens((list) => list?.filter((x) => x.id !== token.id) ?? null);
      if (created?.id === token.id) setCreated(null);
      setError(null);
    } catch (err) {
      setError(message(err));
    }
  }

  return (
    <>
      <Heading as="h2" className="ph-h2" id="tokens">
        {t("tokens.title")}
      </Heading>
      <p className="ph-muted ph-m0">{t("tokens.intro")}</p>
      {error && (
        <Banner variant="critical" title={error} hideTitle description={error} layout="compact" />
      )}
      {created && (
        <div className="ph-box ph-pad ph-stack" role="status">
          <b>{t("tokens.createdOnce")}</b>
          <TextInput
            block
            readOnly
            className="ph-mono"
            aria-label={t("tokens.newToken")}
            value={created.token}
            onFocus={(e) => {
              e.target.select();
            }}
          />
          <div className="ph-row">
            <Button
              onClick={() => {
                navigator.clipboard.writeText(created.token).then(
                  () => {
                    setCopied(true);
                  },
                  () => {
                    setCopied(false);
                  },
                );
              }}
            >
              {copied ? t("tokens.copied") : t("tokens.copy")}
            </Button>
            <Button
              variant="invisible"
              onClick={() => {
                setCreated(null);
              }}
            >
              {t("tokens.done")}
            </Button>
          </div>
        </div>
      )}
      {tokens && tokens.length > 0 && (
        <ul className="ph-box ph-list" aria-label={t("tokens.title")}>
          {tokens.map((token) => (
            <li className="ph-box-row" key={token.id}>
              <div className="ph-stack ph-small">
                <b>{token.name}</b>
                <span className="ph-muted">
                  {token.scopes.map((s) => t(SCOPE_TEXT[s])).join(" · ")}
                  {" — "}
                  {token.project ? token.project.name : t("tokens.allProjects")}
                </span>
                <span className="ph-muted">
                  {token.lastUsedAt
                    ? t("tokens.lastUsed", { date: date.format(new Date(token.lastUsedAt)) })
                    : t("tokens.neverUsed")}
                </span>
              </div>
              {Date.parse(token.expiresAt) <= now ? (
                <Label variant="danger">{t("tokens.expired")}</Label>
              ) : (
                <span className="ph-muted ph-small">
                  {t("tokens.expires", { date: date.format(new Date(token.expiresAt)) })}
                </span>
              )}
              <Button
                size="small"
                variant="danger"
                aria-label={`${t("tokens.revoke")}: ${token.name}`}
                onClick={() => void revoke(token)}
              >
                {t("tokens.revoke")}
              </Button>
            </li>
          ))}
        </ul>
      )}
      {tokens?.length === 0 && !creating && <p className="ph-muted ph-m0">{t("tokens.empty")}</p>}
      {creating ? (
        <TokenForm
          projects={projects}
          onCancel={() => {
            setCreating(false);
          }}
          onCreate={async (input) => {
            const token = await post<TokenCreated>("/api/tokens", input);
            setTokens((list) => [token, ...(list ?? [])]);
            setCreated(token);
            setCopied(false);
            setCreating(false);
            setError(null);
          }}
        />
      ) : (
        <div>
          <Button
            disabled={!tokens || tokens.length >= MAX_TOKENS}
            onClick={() => {
              setCreating(true);
            }}
          >
            {t("tokens.new")}
          </Button>
        </div>
      )}
    </>
  );
}

function TokenForm({
  projects,
  onCreate,
  onCancel,
}: {
  projects: ProjectSummary[];
  onCreate: (input: TokenCreate) => Promise<void>;
  onCancel: () => void;
}) {
  const { t } = useI18n();
  const [name, setName] = useState("");
  // The narrowest useful token is the default: write only, 90 days.
  const [scopes, setScopes] = useState<TokenScope[]>(["write:prompts"]);
  const [project, setProject] = useState(projects[0]?.slug ?? "");
  const [days, setDays] = useState<(typeof TOKEN_DAYS)[number]>(90);
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      await onCreate({ name, scopes, project: project || null, days, password });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t("error.generic"));
      setBusy(false);
    }
  }

  return (
    <form
      className="ph-box ph-form ph-pad"
      aria-label={t("tokens.new")}
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      {error && (
        <Banner variant="critical" title={error} hideTitle description={error} layout="compact" />
      )}
      <FormControl required>
        <FormControl.Label>{t("tokens.name")}</FormControl.Label>
        <TextInput
          block
          value={name}
          maxLength={100}
          onChange={(e) => {
            setName(e.target.value);
          }}
        />
        <FormControl.Caption>{t("tokens.nameHint")}</FormControl.Caption>
      </FormControl>
      <CheckboxGroup>
        <CheckboxGroup.Label>{t("tokens.scopes")}</CheckboxGroup.Label>
        {TOKEN_SCOPES.map((scope) => (
          <FormControl key={scope}>
            <Checkbox
              value={scope}
              checked={scopes.includes(scope)}
              onChange={(e) => {
                const { checked } = e.target;
                setScopes((list) => (checked ? [...list, scope] : list.filter((s) => s !== scope)));
              }}
            />
            <FormControl.Label>{t(SCOPE_TEXT[scope])}</FormControl.Label>
          </FormControl>
        ))}
      </CheckboxGroup>
      <FormControl>
        <FormControl.Label>{t("tokens.project")}</FormControl.Label>
        <Select
          value={project}
          onChange={(e) => {
            setProject(e.target.value);
          }}
        >
          {projects.map((p) => (
            <Select.Option key={p.slug} value={p.slug}>
              {p.name}
            </Select.Option>
          ))}
          <Select.Option value="">{t("tokens.allProjects")}</Select.Option>
        </Select>
      </FormControl>
      <FormControl>
        <FormControl.Label>{t("tokens.days")}</FormControl.Label>
        <Select
          value={String(days)}
          onChange={(e) => {
            setDays(TOKEN_DAYS.find((d) => String(d) === e.target.value) ?? 90);
          }}
        >
          {TOKEN_DAYS.map((d) => (
            <Select.Option key={d} value={String(d)}>
              {t("tokens.daysValue", { days: String(d) })}
            </Select.Option>
          ))}
        </Select>
      </FormControl>
      <FormControl required>
        <FormControl.Label>{t("tokens.password")}</FormControl.Label>
        <TextInput
          block
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(e) => {
            setPassword(e.target.value);
          }}
        />
        <FormControl.Caption>{t("tokens.passwordHint")}</FormControl.Caption>
      </FormControl>
      <div className="ph-row">
        <Button
          type="submit"
          variant="primary"
          loading={busy}
          disabled={name.trim() === "" || scopes.length === 0 || password === ""}
        >
          {t("tokens.create")}
        </Button>
        <Button onClick={onCancel}>{t("form.cancel")}</Button>
      </div>
    </form>
  );
}
