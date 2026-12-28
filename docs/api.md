# API

JSON over HTTPS on the same origin as the web app (`/api/*`). Session in `__Host-` HttpOnly cookies (see `docs/security.md`); every non-GET request needs our `Origin` and `content-type: application/json`. Errors are `{ "error": "<safe message>" }` (plus `requestId` for 4xx/5xx raised by the error handler). Request and response shapes for projects and prompts live in `packages/core/src/projects.ts`.

| Method        | Path                                           | What                                                                                                                                    | Errors                           |
| ------------- | ---------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------- |
| GET           | `/api/health`                                  | liveness                                                                                                                                |                                  |
| GET           | `/api/auth/session`                            | current user or `null` (renews the access token)                                                                                        |                                  |
| POST          | `/api/auth/sign-in`, `/sign-out`, `/refresh`   | session cookies                                                                                                                         | 400, 401, 429                    |
| POST          | `/api/auth/reset`, `/link`, `/password`        | reset flow: `/link` names the link's account, `/password` `{ password, link }` sets it and signs in; email-link session ≤ 1 h old (#61) | 400, 401, 429                    |
| GET           | `/api/me`                                      | signed-in user                                                                                                                          | 401                              |
| PATCH         | `/api/me`                                      | `{ locale?, theme? }`                                                                                                                   | 400, 401                         |
| GET           | `/api/projects`                                | own projects, newest first, with prompt counts                                                                                          | 401                              |
| POST          | `/api/projects`                                | `{ slug, name, description? }` → 201                                                                                                    | 400, 401, 409 (slug)             |
| GET           | `/api/projects/:handle/:project`               | project root: folders and prompts directly inside                                                                                       | 401, 404                         |
| GET           | `/api/projects/:handle/:project/path/*`        | a folder listing or a prompt with its current version; `crumbs` = display names along the path                                          | 401, 404                         |
| GET           | `/api/projects/:handle/:project/folders`       | all folders as paths (for move pickers)                                                                                                 | 401, 404                         |
| GET           | `/api/projects/:handle/:project/contents/*`    | how many folders, prompts and versions a folder holds at any depth                                                                      | 401, 404                         |
| PUT           | `/api/projects/:handle/:project/mark/*`        | `{ favourite: bool }` or `{ copied: true }` for a prompt → 204                                                                          | 400, 401, 404                    |
| GET, POST     | `/api/projects/:handle/:project/notes/*`       | the owner's notes on a prompt, newest first; POST `{ text, version? }` → 201 with the list                                              | 400, 401, 404, 409               |
| PATCH, DELETE | `/api/projects/:handle/:project/notes/*?id=`   | `{ text }` changes a note; DELETE removes it                                                                                            | 400, 401, 404                    |
| GET, POST     | `/api/projects/:handle/:project/values/*`      | value sets of a prompt by name; POST `{ name, values }` → 201 with the list                                                             | 400, 401, 404, 409 (name, limit) |
| PATCH, DELETE | `/api/projects/:handle/:project/values/*?id=`  | `{ name }` renames a set; DELETE removes it → 204                                                                                       | 400, 401, 404, 409               |
| GET           | `/api/prompts`                                 | own prompts across active projects: `?favourite=1`, `?sort=edited\|copied\|title` (first ten, all favourites up to 100)                 | 401                              |
| GET, POST     | `/api/templates`                               | own prompt templates by name (id, name); POST `{ name, body, sections?, variables?, tags?, meta? }` → 201                               | 400, 401, 409 (name, limit)      |
| GET, DELETE   | `/api/templates/:id`                           | content of one template; delete it → 204                                                                                                | 401, 404                         |
| POST          | `/api/projects/:handle/:project/folders`       | `{ parent?, slug, name }` → 201                                                                                                         | 400, 401, 404, 409 (slug)        |
| POST          | `/api/projects/:handle/:project/prompts`       | `{ folder?, slug, title, body, variables?, sections? }` → 201, v1                                                                       | 400, 401, 404, 409 (slug)        |
| PATCH         | `/api/projects/:handle/:project/path/*`        | folder `{ name }`; prompt `{ to }`, `{ title }` or `{ slug }`                                                                           | 400, 401, 404, 409               |
| DELETE        | `/api/projects/:handle/:project/path/*`        | delete a folder (with contents) or a prompt → 204                                                                                       | 401, 404                         |
| GET           | `/api/projects/:handle/:project/tree`          | all folders `{ path, name }` and prompts `{ path, title }`, for the navigation tree                                                     | 401, 404                         |
| GET           | `/api/projects/:handle/:project/versions/*`    | history, newest first; `?n=3` reads one version                                                                                         | 401, 404                         |
| POST          | `/api/projects/:handle/:project/versions/*`    | `{ body, variables?, sections? }` (new version, only on "Save as new version") or `{ restore: n }` → 201                                | 400, 401, 404, 409               |
| PUT           | `/api/projects/:handle/:project/versions/*`    | `{ body, variables?, sections? }` → 200: plain save, edits the current version in place                                                 | 400, 401, 404                    |
| PATCH         | `/api/projects/:handle/:project/versions/*?n=` | `{ labels: [{ name, color }] }` replaces the labels of a version → 204                                                                  | 400, 401, 404                    |
| DELETE        | `/api/projects/:handle/:project/versions/*?n=` | delete one version (never the last) → 204                                                                                               | 400, 401, 404                    |

**API tokens (#84).** A script or agent sends `Authorization: Bearer phub_…` instead of a session; tokens are made in Settings → API tokens (`GET`/`POST /api/tokens`, `DELETE /api/tokens/:id`, session only; creating one needs the password). No `Origin` is needed. A token has an expiry of at most a year, optionally one project, and one or both scopes, which do not include each other:

| Scope           | Allows                                                                                   |
| --------------- | ---------------------------------------------------------------------------------------- |
| `read`          | `GET` of `/api/projects`, a project, its folders, prompts and versions                   |
| `write:prompts` | `POST …/prompts` (new prompt) and `POST …/versions/*` (new version); nothing is replaced |

Everything else answers 403 `tokenNotAllowed`; another project 404; a wrong, revoked or expired token 401; more than 60 requests a minute 429. Example with the token in an environment variable:

```bash
curl -X POST "$HUB/api/projects/<handle>/<project>/prompts" -H "Authorization: Bearer $PROMPT_HUB_TOKEN" -H "Content-Type: application/json" -d '{"slug":"bus-stop","title":"Bus stop","body":"Shot of {{subject}}"}'
```

[`examples/push_prompt.py`](examples/push_prompt.py) does the same for a text file and adds a version when the prompt exists.

**Authorisation.** Projects and prompts are scoped by the signed-in owner; anything else (other user's handle, missing or foreign project) is 404, indistinguishable from "does not exist". Public projects become readable by others in Phase 4. Each endpoint has an "other user → 404" test in `apps/api/test/projects.test.ts`.

**Paths.** Items are addressed like the web URLs (`/path/shots/night/tram`); folders nest up to 7 levels plus the prompt. A folder and a prompt never share a slug in the same parent, so a path is unambiguous; a clash answers 409. Renaming a folder keeps its slug (and URL); deletes are final and cascade.

**Versions.** Every save or restore creates a new immutable version and makes it live; numbers come from a per-prompt counter and are never reused after deletes. Deleting the live version makes the newest remaining one live.

**Variables.** On prompt creation the stored definitions follow the body (`syncDefinitions`): variables used in the body are kept with their given default/description, new ones are added, unused ones are dropped.

**Sections (#99).** `sections` is `[{ name, body }]` (1–20 parts, unique names) or `null` for one text. With sections the server builds `body` from them, joined by an empty line, and ignores the `body` that was sent. Leaving `sections` out saves one text.

**Typed variables (#101).** A definition is `{ name, type?, default?, description?, options?, min?, max? }`. No `type` means text; `select` needs 1–50 different `options`; `number` takes `min` and `max`. A default has to fit its type, otherwise the request is a 400.
