import { useContext, useId, useRef, useState, type ReactElement } from "react";
import { CheckIcon } from "@phosphor-icons/react/dist/csr/Check";
import { DropIcon } from "@phosphor-icons/react/dist/csr/Drop";
import { FlowerIcon } from "@phosphor-icons/react/dist/csr/Flower";
import { QuestionIcon } from "@phosphor-icons/react/dist/csr/Question";
import { XIcon } from "@phosphor-icons/react/dist/csr/X";
import type { ScenePanelConfig, SceneSubject, PanelAction } from "../slots.js";
import { SkyFace } from "./panel-scene.js";
import { PanelMotion, usePanelChange } from "./use-panel-change.js";
import { usePanelAction } from "./use-panel-action.js";

type Scene = ScenePanelConfig["scene"];
const palette = {
  rose: ["#ff8ba1", "#db436d"],
  cream: ["#fffdf1", "#fac594"],
  violet: ["#c9a3ff", "#8c5fda"],
  gold: ["#ffc252", "#ef762c"],
  peach: ["#ffae8c", "#fb716c"],
} as const;

function Plant({ subject }: { subject: SceneSubject }) {
  const { art, hue } = subject;
  const [light, dark] = palette[hue];
  const height =
    art === "seedling" ? 12 : art === "sprout" ? 23 : art === "bud" ? 34 : 42;
  const petals =
    hue === "cream" ? 10 : hue === "violet" ? 5 : hue === "gold" ? 9 : 7;
  return (
    <svg viewBox="0 0 72 82" aria-hidden="true">
      <ellipse cx="36" cy="70" rx="25" ry="8" fill="#3b623d" opacity=".26" />
      <ellipse cx="36" cy="67" rx="21" ry="7" fill="#9c5e46" />
      <ellipse cx="36" cy="65" rx="21" ry="6" fill="#c28354" />
      <path
        d="M22 65h3m17 2h3m-15-4h1"
        stroke="#784737"
        strokeWidth="2.8"
        strokeLinecap="round"
      />
      {art === "soil" ? (
        <path
          d="M32 58h8m-4 -4v8"
          stroke="#fff8da"
          strokeWidth="3"
          strokeLinecap="round"
        />
      ) : (
        <g data-change-id={subject.id} style={{ transformOrigin: "36px 68px" }}>
          <g
            className="scene-sparkles"
            opacity="0"
            fill="#fff9a3"
            stroke="#e2a839"
            strokeWidth="1"
          >
            <path d="M6 6q0 9 7 9q-7 0-7 9q0-9-7-9q7 0 7-9M61 19q0 7 6 7q-6 0-6 7q0-7-6-7q6 0 6-7M51 -3q0 6 5 6q-5 0-5 6q0-6-5-6q5 0 5-6" />
          </g>
          <path
            d={"M36 67q-3 -6 0 -" + height}
            stroke="#195e49"
            strokeWidth="5"
            fill="none"
            strokeLinecap="round"
          />
          <g
            transform={
              art === "seedling" ? "translate(8 14) scale(.78)" : undefined
            }
            stroke="#205e45"
            strokeWidth="2.3"
            strokeLinejoin="round"
          >
            <path d="M36 61Q14 64 13 44Q33 43 36 61" fill="#79d752" />
            <path d="M36 58Q38 39 57 41Q57 59 36 58" fill="#52c982" />
            <path d="M35 60l-11-8M36 58l10-9" strokeWidth="1.6" />
          </g>
          {art === "sprout" && (
            <path
              d="M35 48q-12-8 0-21q11 7 0 21"
              fill="#ade054"
              stroke="#22664a"
              strokeWidth="2"
            />
          )}
          {art === "bud" && (
            <path
              d="M36 40C25 39 22 28 26 18L34 22L39 14L45 22Q53 36 36 40Z"
              fill={light}
              stroke={dark}
              strokeWidth="3"
            />
          )}
          {art === "flower" && (
            <g transform="translate(36 25)">
              {Array.from({ length: petals }, (_, i) => (
                <ellipse
                  key={i}
                  cy="-13"
                  rx={petals > 8 ? 6 : 8.6}
                  ry="10"
                  fill={light}
                  stroke={dark}
                  strokeWidth="1.9"
                  transform={"rotate(" + (i * 360) / petals + ")"}
                />
              ))}
              <circle
                r="12"
                fill="#ffda60"
                stroke="#db823a"
                strokeWidth="1.8"
              />
              <path
                d="M-5 -2v2m10 -2v2M-2 3q2 3 4 0"
                stroke="#543246"
                strokeWidth="2"
                strokeLinecap="round"
                fill="none"
              />
              <path
                d="M-9 2h2m14 0h2"
                stroke="#ff9477"
                strokeWidth="2"
                strokeLinecap="round"
              />
            </g>
          )}
        </g>
      )}
    </svg>
  );
}

function Meadow({ scene }: { scene: Scene }) {
  const id = useId();
  const { night, sky } = scene;
  const wet = sky === "rain" || sky === "storm";
  const dim = night || sky === "storm";
  return (
    <>
      <svg
        aria-hidden="true"
        className="meadow"
        viewBox="0 0 400 240"
        preserveAspectRatio="none"
      >
        <defs>
          <linearGradient id={id} x2="0" y2="1">
            <stop
              stopColor={
                dim ? "#474484" : wet || sky === "fog" ? "#98bcdc" : "#82d9fc"
              }
            />
            <stop offset=".7" stopColor={dim ? "#e49dc1" : "#fff6c7"} />
          </linearGradient>
          <linearGradient id={id + "field"} x2="0" y2="1">
            <stop stopColor={dim ? "#72aba2" : "#cef181"} />
            <stop offset="1" stopColor={dim ? "#215768" : "#67be73"} />
          </linearGradient>
        </defs>
        <rect width="400" height="240" fill={"url(#" + id + ")"} />
        {night &&
          [26, 74, 96, 121, 157, 245, 273, 317, 347, 379].map((x) => (
            <path
              key={x}
              transform={"translate(" + x + " " + (8 + (x % 54)) + ")"}
              d="M0 -5Q1 0 5 0Q0 1 0 5Q-1 0 -5 0Q0 -1 0 -5"
              fill="#fff5c4"
            />
          ))}
        <g
          className="sky-drift"
          fill={dim ? "#cfc9eb" : "#fff"}
          opacity={night ? 0.4 : 0.87}
        >
          {[
            [-19, 48],
            [90, 19],
            [254, 37],
            [343, 51],
            ...(sky !== "clear"
              ? [
                  [127, 48],
                  [296, 9],
                ]
              : []),
          ].map(([x, y]) => (
            <path
              key={x}
              transform={"translate(" + x + " " + y + ")"}
              d="M0 16a10 10 0 0 1 13-10a15 15 0 0 1 28 2a9 9 0 0 1 7 17H9A9 9 0 0 1 0 16"
            />
          ))}
        </g>
        <path
          d="M0 69Q80 52 175 104Q296 52 400 76V170H0Z"
          fill={dim ? "#617ba0" : "#71c4ae"}
        />
        <path
          d="M0 102Q92 93 167 103T400 56V173H0Z"
          fill={dim ? "#418688" : "#54b991"}
        />
        <g fill={dim ? "#366c72" : "#43a880"}>
          {[0, 25, 51, 68, 319, 358, 383, 400].map((x) => (
            <g
              key={x}
              transform={"translate(" + x + " " + (103 + (x % 18)) + ")"}
            >
              <ellipse cy="-16" rx="17" ry={26 + (x % 14)} />
              <path
                d="M0 7v-40m0 20l-7-7m7-2l6-5"
                stroke={dim ? "#265969" : "#218570"}
                fill="none"
                strokeWidth="3"
                strokeLinecap="round"
              />
            </g>
          ))}
        </g>
        <path d="M0 116Q171 84 400 116V240H0Z" fill={"url(#" + id + "field)"} />
        <path
          d="M0 170Q122 188 247 163T400 160V240H0Z"
          fill={dim ? "#174e66" : "#4aaf6a"}
          opacity=".22"
        />
        {Array.from({ length: 53 }, (_, i) => (
          <path
            key={i}
            transform={
              "translate(" +
              ((i * 83) % 400) +
              " " +
              (117 + ((i * 31) % 108)) +
              ")"
            }
            d={i % 3 ? "M-2-2L0 1L2-3" : "M-1 0H1"}
            fill="none"
            stroke={i % 3 ? "#21936b" : "#fff8b7"}
            opacity={i % 3 ? 0.45 : 1}
            strokeLinecap="round"
            strokeWidth={i % 3 ? 2 : 4}
          />
        ))}
        {(wet || sky === "snow") && (
          <g
            className="sky-fall"
            stroke="#fff"
            strokeLinecap="round"
            strokeWidth={wet ? 2 : 4}
          >
            {Array.from({ length: 38 }, (_, i) => (
              <path
                key={i}
                d={
                  "M" +
                  i * 11 +
                  " " +
                  ((i * 43) % 128) +
                  (wet ? "l-3 7" : "v.3")
                }
              />
            ))}
          </g>
        )}
      </svg>
      <svg className="meadow-face" aria-hidden="true" viewBox="-32 -35 64 68">
        <SkyFace sky={sky} night={night} />
      </svg>
      {!wet && !night && (
        <svg className="sky-fly" aria-hidden="true" viewBox="0 0 34 27">
          <path
            d="M17 14C2-10-4 10 7 15C-1 25 13 27 17 16C21 27 35 25 27 15C38 10 32-10 17 14Z"
            fill="#ff997e"
            stroke="#8a4162"
            strokeWidth="2"
          />
          <path
            d="M17 20V9l-3-4m3 4l4-4"
            stroke="#633953"
            strokeWidth="2"
            fill="none"
            strokeLinecap="round"
          />
        </svg>
      )}
    </>
  );
}

function bloom(nodes: Element[]) {
  return nodes.flatMap((node) => {
    const animations = [
      node.animate(
        [
          { transform: "scale(.65,.5)" },
          { transform: "scale(1.09,1.14)" },
          { transform: "scale(1)" },
        ],
        { duration: 560, easing: "ease-out" },
      ),
    ];
    const sparkles = node.querySelector(".scene-sparkles");
    if (sparkles)
      animations.push(
        sparkles.animate(
          [
            { opacity: 0, transform: "translateY(12px)" },
            { opacity: 1, offset: 0.35 },
            { opacity: 0, transform: "translateY(-8px)" },
          ],
          { duration: 780, easing: "ease-out" },
        ),
      );
    return animations;
  });
}

function SceneAction({
  action,
  tool,
}: {
  action: PanelAction;
  tool: Scene["tool"];
}) {
  const { run, pending, error } = usePanelAction();
  const [attempted, setAttempted] = useState<string>();
  return (
    <>
      <button
        type="button"
        className="scene-action"
        aria-busy={pending}
        aria-disabled={pending || action.disabled}
        onClick={() => {
          if (!action.disabled && !pending) {
            setAttempted(action.id);
            void run(action.onClick);
          }
        }}
      >
        {tool === "water" &&
          (action.disabled ? (
            <CheckIcon size={19} weight="bold" aria-hidden="true" />
          ) : (
            <DropIcon size={19} weight="fill" aria-hidden="true" />
          ))}
        {pending ? "Working…" : action.label}
      </button>
      {error && attempted === action.id && (
        <span className="scene-error" role="alert">
          {error}
        </span>
      )}
    </>
  );
}

export function SceneSurface({
  panel,
}: {
  panel: ScenePanelConfig;
}): ReactElement {
  const { actions, scene, change } = panel;
  const motion = useContext(PanelMotion);
  const root = usePanelChange<HTMLDivElement>(change, bloom);
  const [inspection, inspect] = useState<{ id: string; revision?: number }>();
  const current =
    scene.subjects.find(
      (subject) =>
        subject.id ===
        (inspection?.revision === change?.revision
          ? inspection?.id
          : undefined),
    ) ??
    scene.subjects.find((subject) => subject.id === scene.focusId) ??
    scene.subjects[0];
  const action =
    actions?.find((a) => a.id === current?.actionId) ??
    (current && current.id !== scene.focusId
      ? { id: "back", label: "Back", onClick: () => inspect(undefined) }
      : undefined);
  const [help, setHelp] = useState(false);
  const tip = useRef<HTMLButtonElement>(null);
  const guideId = useId();
  return (
    <div
      className="scene-surface"
      ref={root}
      data-motion={motion}
      onKeyDown={(event) => {
        if (help && event.key === "Escape") {
          event.stopPropagation();
          event.preventDefault();
          setHelp(false);
          tip.current?.focus();
        }
      }}
    >
      <style href="ragdoll-scene-surface" precedence="default">
        {sceneStyles}
      </style>
      <Meadow scene={scene} />
      <div className="scene-counter">
        <FlowerIcon weight="fill" size={20} aria-hidden="true" />
        {scene.counter.value} {scene.counter.label}
      </div>
      <button
        type="button"
        className="scene-help"
        aria-label={help ? "Close guide" : scene.guide.title}
        aria-expanded={help}
        aria-controls={guideId}
        ref={tip}
        onClick={() => setHelp(!help)}
      >
        {help ? (
          <XIcon aria-hidden="true" size={18} />
        ) : (
          <QuestionIcon size={23} aria-hidden="true" weight="bold" />
        )}
      </button>
      <div id={guideId} className="scene-guide" hidden={!help}>
        <strong>{scene.guide.title}</strong>
        <p>{scene.guide.body}</p>
      </div>
      <div className="scene-plants" inert={help}>
        {scene.subjects.map((subject) => (
          <button
            key={subject.id}
            type="button"
            aria-label={subject.label + ", " + subject.detail}
            aria-pressed={subject === current}
            onClick={() =>
              inspect({ id: subject.id, revision: change?.revision })
            }
          >
            <Plant subject={subject} />
          </button>
        ))}
      </div>
      {current && (
        <div className="scene-controls" inert={help}>
          <div className="scene-description" role="status" aria-atomic="true">
            <strong>{current.label}</strong>
            <span>{current.detail}</span>
          </div>
          {action && (
            <SceneAction
              action={action}
              tool={current.id === scene.focusId ? scene.tool : undefined}
            />
          )}
        </div>
      )}
    </div>
  );
}

const sceneStyles = `
.scene-surface{container-type:size;flex:1;position:relative;isolation:isolate;overflow:hidden;color:#352850;font-size:14px;min-height:0}
.scene-surface .meadow{position:absolute;inset:0;width:100%;height:100%;z-index:-1}
.scene-surface .meadow-face{position:absolute;top:3%;left:50%;transform:translateX(-50%);height:min(30%,22cqw)}
.scene-surface .sky-fly{position:absolute;top:25%;left:68%;width:7%}
.scene-surface button{font:inherit;cursor:pointer;color:inherit;border:none;display:flex;align-items:center;justify-content:center;padding:0}
.scene-surface button:focus-visible{outline:3px solid #5532be;outline-offset:2px;box-shadow:0 0 0 5px white}
.scene-counter,.scene-surface .scene-help,.scene-controls,.scene-guide{background:#fffdf4f5;border:1px solid #ffffffc9;box-shadow:0 3px 0 #33326824}
.scene-counter,.scene-surface .scene-help{position:absolute;top:10px;display:flex;align-items:center;justify-content:center;border-radius:30px}
.scene-counter{left:12px;padding:6px 11px;font:600 14px var(--font-display,system-ui);gap:6px}
.scene-counter svg{color:#ee5f88}
.scene-surface .scene-help{width:36px;height:36px;right:12px;z-index:2}
.scene-surface .scene-help:hover{background:white}
.scene-guide:not([hidden]){display:grid;align-content:center;position:absolute;inset:6px;z-index:1;padding:8px 44px 8px 14px;border-radius:18px;font-size:clamp(12px,6cqh,16px);line-height:1.35;background:#fffdf4}
.scene-guide strong,.scene-description strong{font:600 16px/1.15 var(--font-display,system-ui)}
.scene-guide p{margin:6px 0 0}
.scene-plants{position:absolute;inset:26% 4% 29%;display:flex;align-items:end;justify-content:space-evenly}
.scene-plants button{position:relative;isolation:isolate;width:20%;height:100%;background:transparent;border-radius:48%;align-items:end}
.scene-plants button svg{width:100%;max-height:100%;overflow:visible}
.scene-plants button:nth-child(even){bottom:6%}
.scene-plants button::before{content:"";position:absolute;bottom:3%;width:83%;height:22%;border-radius:50%;z-index:-1}
.scene-plants button[aria-pressed=true]::before{background:#fff7a4;box-shadow:0 0 12px #fff397}
.scene-plants button:hover::before{outline:2px dashed #fff}
.scene-controls{position:absolute;bottom:10px;left:12px;right:12px;display:flex;align-items:center;padding:6px 7px 6px 14px;gap:6px;border-radius:19px}
.scene-description{display:grid;min-width:0;flex:1;gap:2px}
.scene-description span{font-size:13px;line-height:1.2}
.scene-surface .scene-action{padding:0 14px;min-height:38px;gap:6px;font-weight:750;border-radius:14px;background:#5c42be;color:white;box-shadow:0 2px #3d2a87}
.scene-surface .scene-action[aria-disabled=true]{background:#ddf4dd;color:#20563e;box-shadow:none;cursor:default}
.scene-action:not([aria-disabled=true]):hover{background:#482aa9}
.scene-error{position:absolute;bottom:100%;left:0;right:0;background:#fff5ef;padding:8px;border-radius:10px;color:#8d2640}
@container (height < 208px){
 .scene-controls{bottom:6px;padding-block:4px}
 .scene-plants{bottom:30%}
 .scene-counter,.scene-surface .scene-help{top:6px}
}
@container (height < 165px){
 .scene-plants{bottom:36%;top:23%}
 .scene-description span{font-size:12px}
 .scene-guide{overflow:auto;align-content:safe center}
 .scene-controls{bottom:4px;padding-block:3px}
}
@media (prefers-reduced-motion:no-preference){
 .scene-surface[data-motion=true] .sky-drift{animation:sky-drift 9s ease-in-out infinite alternate}
 .scene-surface[data-motion=true] .sky-fly{animation:sky-fly 4s ease-in-out infinite alternate}
 .scene-surface[data-motion=true] .sky-fall{animation:sky-fall 1.6s linear infinite}
 .scene-surface[data-motion=true] .scene-plants svg{transition:transform .18s ease-out}
 .scene-surface[data-motion=true] .scene-plants button:hover svg{transform:translateY(-4px) rotate(-4deg)}
}
`;
