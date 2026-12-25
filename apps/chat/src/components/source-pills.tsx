import {
  sourceCitationSchema,
  type SourceCitation,
} from "../../shared/conversation";
import { useState } from "react";
import { Icon } from "./ui/icons";

export function SourcePills({
  sources,
}: {
  sources: readonly SourceCitation[];
}) {
  const safeSources: { source: SourceCitation; url: URL }[] = [];
  for (const source of sources) {
    if (!sourceCitationSchema.safeParse(source).success) continue;
    safeSources.push({ source, url: new URL(source.url) });
  }
  if (!safeSources.length) return null;
  return (
    <div className="source-pills" aria-label="Sources">
      {safeSources.map(({ source, url }) => (
        <a
          key={source.url}
          className="source-pill"
          href={source.url}
          target="_blank"
          rel="noopener noreferrer"
          title={`${source.title} — ${url.hostname}`}
        >
          <SourceIcon key={url.origin} hostname={url.hostname} />
          <span>{source.title}</span>
          <Icon name="external" size={10} />
        </a>
      ))}
    </div>
  );
}

function SourceIcon({ hostname }: { hostname: string }) {
  const [failed, setFailed] = useState(false);
  return failed ? (
    <Icon name="globe" size={12} />
  ) : (
    <img
      className="source-favicon"
      src={`https://www.google.com/s2/favicons?domain=${encodeURIComponent(hostname)}&sz=32`}
      width="14"
      height="14"
      alt=""
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
    />
  );
}
