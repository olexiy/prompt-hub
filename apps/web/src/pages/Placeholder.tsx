import { signInPath, type Route } from "@prompt-hub/core";
import { Heading, Text } from "@primer/react";
import { useI18n } from "../i18n";
import { RouterLink } from "../router";

/** User, project and folder/prompt pages until their features land (#25 and later). */
export function Placeholder({ route }: { route: Route }) {
  const { t } = useI18n();
  let body = "";
  if (route.name === "user") body = t("placeholder.user", { handle: route.handle });
  if (route.name === "project") {
    body = t("placeholder.project", { handle: route.handle, project: route.project });
  }
  if (route.name === "item") body = t("placeholder.prompt");
  return (
    <div className="ph-blank">
      <Heading as="h1" className="ph-h2">
        {t("placeholder.title")}
      </Heading>
      <Text as="p" className="ph-muted">
        {body}
      </Text>
    </div>
  );
}

/** A signed-out visitor may simply lack access, so they are offered to sign in and come back. */
export function NotFound({ signedOut = false }: { signedOut?: boolean }) {
  const { t } = useI18n();
  return (
    <div className="ph-blank">
      <Heading as="h1" className="ph-h2">
        {t("notFound.title")}
      </Heading>
      <Text as="p" className="ph-muted">
        {t("notFound.body", { path: window.location.pathname })}
      </Text>
      {signedOut ? (
        <>
          <Text as="p" className="ph-muted">
            {t("notFound.signIn")}
          </Text>
          <RouterLink href={signInPath(window.location.pathname)}>{t("auth.signIn")}</RouterLink>
        </>
      ) : (
        <RouterLink href="/">{t("notFound.home")}</RouterLink>
      )}
    </div>
  );
}
