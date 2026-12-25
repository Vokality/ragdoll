import { useContext, useId, type ReactElement } from "react";
import type { PanelScene } from "../slots.js";
import { PanelMotion } from "./use-panel-change.js";

export function SkyFace({
  night,
  sky,
}: Pick<PanelScene, "night" | "sky">): ReactElement {
  const wet = sky === "rain" || sky === "storm";
  return (
    <>
      {" "}
      {!night &&
        !wet &&
        Array.from({ length: 12 }, (_, i) => (
          <path
            key={i}
            d="M0 -24v-4"
            stroke="#ffb136"
            strokeLinecap="round"
            strokeWidth="3"
            transform={"rotate(" + i * 30 + ")"}
          />
        ))}
      {wet && (
        <g transform="translate(0 -20) rotate(-9)">
          <path d="M0 -6V10" stroke="#573971" strokeWidth="3" />
          <path
            d="M-27 3Q-23 -13 0 -13Q23 -13 27 3Q16 -2 9 3Q0 -2 -9 3Q-17 -2 -27 3"
            fill="#ef648d"
            stroke="#783b65"
            strokeWidth="1.5"
          />
        </g>
      )}
      <circle r="20" fill={night ? "#fff3bc" : "#ffcf54"} />
      <path
        d="M-8 -3v3m16 -3v3M-3 4q3 4 6 0"
        fill="none"
        stroke="#483045"
        strokeWidth="3"
        strokeLinecap="round"
      />
      {sky === "clear" && !night && (
        <path
          d="M-17 -6H17M-14 -6Q-12 8 -3 -1L-2 -6M14 -6Q12 8 3 -1L2 -6"
          fill="#473559"
          stroke="#473559"
          strokeWidth="2"
          strokeLinecap="round"
        />
      )}
      <path
        d="M-14 3h3m22 0h3"
        stroke="#ff9079"
        strokeWidth="4"
        strokeLinecap="round"
      />
    </>
  );
}

/** Small optional landscape. All meaningful values also appear as text in the panel. */
export function Landscape({ scene }: { scene: PanelScene }): ReactElement {
  const { night, sky } = scene;
  const motion = useContext(PanelMotion);
  const gradient = useId();
  const wet = sky === "rain" || sky === "storm";
  const dim = night || sky === "storm";
  return (
    <figure className="panel-scene">
      {scene.caption && (
        <figcaption>
          <strong>{scene.caption.label}</strong>
          <span>{scene.caption.detail}</span>
        </figcaption>
      )}
      <svg
        aria-hidden="true"
        className="panel-landscape"
        data-motion={motion}
        viewBox={scene.caption ? "100 0 110 88" : "0 0 320 88"}
        preserveAspectRatio="xMidYMid slice"
      >
        <defs>
          <linearGradient id={gradient} x2="0" y2="1">
            <stop
              stopColor={
                dim ? "#45427b" : wet || sky === "fog" ? "#a3bdde" : "#82d5fa"
              }
            />
            <stop offset="1" stopColor={night ? "#c797bf" : "#fff2c4"} />
          </linearGradient>
        </defs>
        <rect width="320" height="88" fill={"url(#" + gradient + ")"} />
        {night &&
          [19, 114, 170, 218, 286].map((x) => (
            <path
              key={x}
              transform={"translate(" + x + " " + (12 + (x % 23)) + ")"}
              d="M-4 0Q0 0 0 -5Q0 0 4 0Q0 0 0 5Q0 0 -4 0"
              fill="white"
            />
          ))}
        <g transform={wet ? "translate(154 39)" : "translate(154 34)"}>
          <SkyFace night={night} sky={sky} />
        </g>
        <g
          className="sky-drift"
          fill={dim ? "#c3c5e9" : "#fffdf4"}
          opacity={night ? 0.68 : 0.94}
        >
          {[31, 236, ...(sky !== "clear" ? [101, 176] : [])].map((x) => (
            <path
              key={x}
              transform={
                "translate(" + x + " " + (x === 101 ? 36 : 10 + (x % 20)) + ")"
              }
              d="M0 15a9 9 0 0 1 10-9a14 14 0 0 1 27 3a8 8 0 1 1 3 15H8a9 9 0 0 1-8-9"
            />
          ))}
        </g>
        {(wet || sky === "snow") && (
          <g
            className="sky-fall"
            stroke="white"
            strokeLinecap="round"
            strokeWidth={wet ? 2 : 4}
          >
            {Array.from({ length: 24 }, (_, i) => (
              <path
                key={i}
                d={
                  "M" +
                  (10 + i * 13) +
                  " " +
                  (30 + ((i * 19) % 29)) +
                  (wet ? "l-3 7" : "v.2")
                }
              />
            ))}
          </g>
        )}
        {sky === "storm" && (
          <path fill="#ffe555" d="M209 39h-10l-7 15h7l-4 12 16-19h-8z" />
        )}
        <path
          fill={dim ? "#477583" : "#6bbf94"}
          d="M0 54Q58 40 145 69T320 48V88H0Z"
        />
        <path
          fill={dim ? "#365b6a" : "#96d876"}
          d="M0 78Q150 44 320 71V88H0Z"
        />
        {Array.from({ length: 22 }, (_, i) => (
          <circle
            key={i}
            cx={i * 15}
            cy={69 + ((i * 7) % 19)}
            r={(i % 2) + 1}
            fill="#fff2ab"
          />
        ))}
      </svg>
    </figure>
  );
}
