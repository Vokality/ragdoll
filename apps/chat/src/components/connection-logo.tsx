import { useState } from "react";
import figma from "../../assets/connections/figma.png";
import sentry from "../../assets/connections/getsentry.png";
import github from "../../assets/connections/github.png";
import linear from "../../assets/connections/linear.png";
import notion from "../../assets/connections/makenotion.png";
import microsoft from "../../assets/connections/microsoft.png";
import stripe from "../../assets/connections/stripe.png";
import todoist from "../../assets/connections/todoist.png";
import {
  endpointKey,
  featuredConnections,
} from "../../shared/connection-catalog";
import { Icon } from "./ui/icons";

const logos: Record<(typeof featuredConnections)[number]["name"], string> = {
  Figma: figma,
  GitHub: github,
  Linear: linear,
  "Microsoft Learn": microsoft,
  Notion: notion,
  Sentry: sentry,
  Stripe: stripe,
  Todoist: todoist,
};
// Match the actual endpoint. A user-editable connection name is not an identity.
const featuredLogos = new Map(
  featuredConnections.map((item) => [
    endpointKey(item.serverUrl),
    logos[item.name],
  ]),
);

export function ConnectionLogo({
  serverUrl,
  githubAvatarId,
}: {
  serverUrl: string;
  githubAvatarId?: string;
}) {
  const [failed, setFailed] = useState<string>();
  const src =
    featuredLogos.get(endpointKey(serverUrl)) ??
    (githubAvatarId
      ? `https://avatars.githubusercontent.com/u/${githubAvatarId}?s=80`
      : undefined);
  if (!src || src === failed)
    return (
      <span className="connection-logo" aria-hidden="true">
        <Icon name="globe" size={20} />
      </span>
    );
  return (
    <img
      className="connection-logo"
      src={src}
      width={34}
      height={34}
      alt=""
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => setFailed(src)}
    />
  );
}
