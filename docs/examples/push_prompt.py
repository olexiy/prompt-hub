"""Add a prompt to Prompt Hub with a personal API token (docs/api.md, #84). Standard library only.

    set PROMPT_HUB_TOKEN=phub_...        (never on the command line and never in a file in git)
    python push_prompt.py olexiy/comfy-h3/shots bus-stop "Bus stop, 9 s" prompt.txt

If the prompt exists already, its text becomes a new version.
"""

import json
import os
import sys
import urllib.error
import urllib.request

HUB = os.environ.get("PROMPT_HUB_URL", "https://prompt-hub.ol-sakura.workers.dev")


def call(path: str, body: dict) -> int:
    """POST JSON; the HTTP status, with the server's message on stderr when it refuses."""
    request = urllib.request.Request(
        HUB + path,
        data=json.dumps(body).encode(),
        headers={
            "Authorization": "Bearer " + os.environ["PROMPT_HUB_TOKEN"],
            "Content-Type": "application/json",
            "User-Agent": "push-prompt",
        },
    )
    try:
        with urllib.request.urlopen(request, timeout=30) as response:
            return response.status
    except urllib.error.HTTPError as error:
        print(error.code, error.read().decode(errors="replace"), file=sys.stderr)
        return error.code


def main() -> int:
    target, slug, title, file = sys.argv[1:5]
    handle, project, *folder = target.strip("/").split("/")
    with open(file, encoding="utf-8") as source:
        text = source.read()
    base = f"/api/projects/{handle}/{project}"
    status = call(f"{base}/prompts", {"folder": folder, "slug": slug, "title": title, "body": text})
    if status == 409:
        status = call(f"{base}/versions/{'/'.join([*folder, slug])}", {"body": text})
    return 0 if status == 201 else 1


if __name__ == "__main__":
    sys.exit(main())
