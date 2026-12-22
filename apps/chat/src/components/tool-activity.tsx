import { createElement, useEffect, useId, useState } from "react";
import { getSlotIcon } from "@vokality/ragdoll-extensions/ui";
import type { PanelProgress } from "@vokality/ragdoll-extensions/slots";
import type { ToolActivity } from "../../shared/extensions";
import type { ExperienceService } from "../application/experience-service";
import "../styles/tool-activity.css";

function Globe() {
  const mask = useId();
  return (
    <svg viewBox="0 0 40 40" aria-hidden="true">
      <defs>
        <clipPath id={mask}>
          <circle cx="20" cy="20" r="16" />
        </clipPath>
      </defs>
      <circle cx="20" cy="20" r="16" fill="#72d6ff" />
      <g clipPath={`url(#${mask})`}>
        <g
          className="globe-land"
          fill="#7beaac"
          stroke="#318477"
          strokeWidth="1.3"
        >
          {[0, 40].map((x) => (
            <path
              key={x}
              transform={`translate(${x} 0)`}
              d="M1 6L14 1L20 8L16 14L10 14L9 18L4 16ZM12 20L19 18L27 22L22 30L17 35L16 27L12 25ZM26 4L37 5L39 15L32 21L28 17L22 15Z"
            />
          ))}
        </g>
      </g>
      <circle
        cx="20"
        cy="20"
        r="16"
        stroke="#443666"
        strokeWidth="2.4"
        fill="none"
      />
      <path
        d="M10 14Q12 10 16 9"
        fill="none"
        stroke="white"
        strokeWidth="2.5"
        strokeLinecap="round"
      />
    </svg>
  );
}

/** The status region already names the tool, so steps are not announced. */
function ActivityProgress({ current, total, label }: PanelProgress) {
  return (
    <span className="activity-progress" aria-hidden="true">
      <progress value={current} max={total} />
      {label && <span>{label}</span>}
    </span>
  );
}

export function ActivityIndicator({
  subscribe,
  reportError,
}: {
  subscribe: ExperienceService["watchActivity"];
  reportError: (error: unknown) => void;
}) {
  const [activity, setActivity] = useState<ToolActivity | null>(null);
  useEffect(
    () => subscribe(setActivity, reportError),
    [subscribe, reportError],
  );
  return (
    <div className="tool-activity" role="status" aria-atomic="true">
      {activity && (
        <>
          <span className="activity-icon" aria-hidden="true">
            {activity.icon === "globe" ? (
              <Globe />
            ) : (
              createElement(getSlotIcon(activity.icon), { size: 32 })
            )}
            <span className="activity-orbit" />
          </span>
          <span className="activity-label">{activity.label}</span>
          {activity.progress && <ActivityProgress {...activity.progress} />}
        </>
      )}
    </div>
  );
}
