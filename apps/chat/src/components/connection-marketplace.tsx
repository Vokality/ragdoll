import { ConnectionLogo } from "./connection-logo";
import { useEffect, useRef, useState } from "react";
import {
  endpointKey,
  featuredConnections,
  type CatalogPage,
  type CatalogSearch,
  type ConnectionListing,
} from "../../shared/connection-catalog";
import type { ConnectionInfo } from "../../shared/connections";
import type { ConnectionManagementService } from "../application/connection-management-service";
import { Button } from "./ui/button";
import { Icon } from "./ui/icons";
import { TextInput } from "./ui/input";

type RequestState = "loading" | "ready" | "error";

function useMarketplace(service: ConnectionManagementService) {
  const [request, setRequest] = useState<CatalogSearch>({ query: "" });
  const [state, setState] = useState<RequestState>("loading");
  const [page, setPage] = useState<CatalogPage>({ listings: [] });

  useEffect(() => {
    let active = true;
    void service.searchCatalog(request).then(
      (result) => {
        if (!active) return;
        setPage((previous) => {
          const listings = new Map(
            previous.listings.map((item) => [
              endpointKey(item.serverUrl),
              item,
            ]),
          );
          for (const item of result.listings)
            listings.set(endpointKey(item.serverUrl), item);
          return {
            listings: [...listings.values()],
            nextCursor: result.nextCursor,
          };
        });
        setState("ready");
      },
      () => {
        if (active) setState("error");
      },
    );
    return () => {
      active = false;
    };
  }, [request, service]);

  function load(next: CatalogSearch) {
    if (!next.cursor) setPage({ listings: [] });
    setState("loading");
    setRequest(next);
  }

  return { state, request, page, load };
}

const featuredUrls = new Set(
  featuredConnections.map((item) => endpointKey(item.serverUrl)),
);

function ListingRow({
  listing,
  saved,
  onSelect,
}: {
  listing: ConnectionListing;
  saved: boolean;
  onSelect: (listing: ConnectionListing) => void;
}) {
  const host = new URL(listing.serverUrl).hostname;
  return (
    <Button
      className="marketplace-item"
      variant="plain"
      disabled={saved}
      aria-label={`${listing.name} · ${host}${saved ? " · Saved" : ""}`}
      onClick={() => onSelect(listing)}
    >
      <ConnectionLogo
        serverUrl={listing.serverUrl}
        githubAvatarId={listing.origin?.avatarId}
      />
      <span className="marketplace-info">
        <strong>{listing.name}</strong>
        <span className="marketplace-host">{host}</span>
        {listing.description && (
          <span className="marketplace-description">{listing.description}</span>
        )}
      </span>
      {saved ? (
        <span className="marketplace-saved">Saved</span>
      ) : (
        <Icon name="next" size={17} />
      )}
    </Button>
  );
}

export function ConnectionMarketplace({
  service,
  connections,
  onSelect,
  onCustom,
  onDone,
}: {
  service: ConnectionManagementService;
  connections: ConnectionInfo[];
  onSelect: (listing: ConnectionListing) => void;
  onCustom: () => void;
  onDone: () => void;
}) {
  const [text, setText] = useState("");
  const search = useRef<HTMLInputElement>(null);
  const { state, request, page, load } = useMarketplace(service);
  const query = text.trim();
  const submitted = query === request.query;
  const words = query.toLowerCase().split(/\s+/);
  const matches = (item: ConnectionListing) =>
    words.every((word) =>
      `${item.name} ${item.description} ${item.serverUrl}`
        .toLowerCase()
        .includes(word),
    );
  const featured = featuredConnections.filter(matches);
  const registry = page.listings.filter(
    (item) =>
      !featuredUrls.has(endpointKey(item.serverUrl)) &&
      (submitted || matches(item)),
  );
  const saved = new Set(
    connections
      .filter((item) => item.transport !== "stdio")
      .map((item) => endpointKey(item.serverUrl)),
  );
  const rows = (items: readonly ConnectionListing[]) =>
    items.map((item) => (
      <ListingRow
        key={item.serverUrl}
        listing={item}
        saved={saved.has(endpointKey(item.serverUrl))}
        onSelect={onSelect}
      />
    ));

  return (
    <div className="marketplace">
      <div className="marketplace-header">
        <div className="connections-heading">
          <h3 id="marketplace-title">MCP marketplace</h3>
          <Button variant="ghost" onClick={onCustom}>
            Custom server
          </Button>
        </div>
        <form
          role="search"
          aria-label="Find a service"
          onSubmit={(event) => {
            event.preventDefault();
            if (submitted && state === "loading") return;
            load({ query });
          }}
        >
          <TextInput
            ref={search}
            type="search"
            value={text}
            maxLength={100}
            aria-label="Search services"
            aria-describedby="marketplace-privacy"
            autoComplete="off"
            spellCheck={false}
            placeholder="Search services…"
            onChange={(event) => {
              const value = event.target.value;
              setText(value);
              if (!value.trim() && request.query) load({ query: "" });
            }}
          />
          <Button
            variant="primary"
            type="submit"
            disabled={submitted && state === "loading"}
          >
            Search
          </Button>
        </form>
        <p className="connections-hint" id="marketplace-privacy">
          Search sends your query to the GitHub MCP Registry.
        </p>
      </div>
      {connections.length > 0 && (
        <Button variant="secondary" onClick={onDone}>
          My connections ({connections.length})
        </Button>
      )}
      {featured.length > 0 && (
        <section>
          <h4>Featured</h4>
          {rows(featured)}
        </section>
      )}
      <section>
        <h4>GitHub MCP Registry</h4>
        {rows(registry)}
        <div className="marketplace-feedback" role="status">
          {!submitted && <p>Choose Search to check the full registry.</p>}
          {submitted && state === "loading" && <p>Loading services…</p>}
          {submitted &&
            state === "ready" &&
            !registry.length &&
            !page.nextCursor && (
              <p>
                {featured.length
                  ? "No additional compatible services found."
                  : "No compatible services found. Try another name or add a custom server."}
              </p>
            )}
          {submitted && state === "error" && (
            <>
              <p>
                Couldn’t load the registry. Featured services and custom servers
                are still available.
              </p>
              <Button onClick={() => load({ ...request })}>Try again</Button>
            </>
          )}
          {submitted &&
            state === "ready" &&
            !registry.length &&
            page.nextCursor && <p>No compatible services on this page.</p>}
          {submitted && state === "ready" && page.nextCursor && (
            <Button onClick={() => load({ query, cursor: page.nextCursor })}>
              Load more
            </Button>
          )}
          {text && (
            <Button
              variant="ghost"
              onClick={() => {
                setText("");
                if (request.query) load({ query: "" });
                search.current?.focus();
              }}
            >
              Clear search
            </Button>
          )}
        </div>
      </section>
    </div>
  );
}
