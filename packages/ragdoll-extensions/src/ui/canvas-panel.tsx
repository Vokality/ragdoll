import type { CanvasPanelConfig } from "../slots.js";
import { usePanelChange } from "./use-panel-change.js";
import { useId, type ReactElement } from "react";
import type { CanvasElement } from "../canvas.js";

function Element({ element }: { element: CanvasElement }) {
  const paint = {
    "data-change-id": element.id,
    fill: element.fill,
    stroke: element.stroke,
    strokeWidth: element.strokeWidth,
    opacity: element.opacity,
  };
  switch (element.type) {
    case "rect":
      return (
        <rect
          pathLength={1}
          {...paint}
          x={element.x}
          y={element.y}
          width={element.width}
          height={element.height}
          rx={element.radius}
        />
      );
    case "ellipse":
      return (
        <ellipse
          pathLength={1}
          {...paint}
          cx={element.cx}
          cy={element.cy}
          rx={element.rx}
          ry={element.ry}
        />
      );
    case "path":
      return (
        <path
          pathLength={1}
          {...paint}
          d={element.d}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      );
    case "text":
      return (
        <text
          {...paint}
          x={element.x}
          y={element.y}
          fontSize={element.fontSize}
          fontFamily="sans-serif"
          textAnchor={element.anchor}
        >
          {element.text}
        </text>
      );
  }
}

/** Trace geometry in edit order, independent of the SVG's back-to-front layer order. */
function drawElements(nodes: Element[]) {
  const stagger = Math.min(270, 850 / Math.max(1, nodes.length - 1));
  const animations: Animation[] = [];
  const svg = nodes[0]?.closest("svg");
  const pencil = svg?.querySelector(".drawing-pencil");
  // Follow a single outline per batch. Darting between overlapping strokes
  // can make a large drawing difficult to follow.
  let traced = false;
  nodes.forEach((node, index) => {
    const timing = {
      duration: 520,
      delay: index * stagger,
      easing: "cubic-bezier(.32,0,.25,1)",
      fill: "backwards",
    } satisfies KeyframeAnimationOptions;
    if (
      node instanceof SVGGeometryElement &&
      node.getAttribute("stroke") !== "none" &&
      Number(node.getAttribute("stroke-width")) > 0
    ) {
      if (!traced && pencil && svg) {
        const length = node.getTotalLength();
        if (length > 0) {
          const scale =
            Math.min(svg.viewBox.baseVal.width, svg.viewBox.baseVal.height) /
            300;
          const frames = Array.from({ length: 33 }, (_, i) => {
            const { x, y } = node.getPointAtLength((length * i) / 32);
            return {
              opacity: i === 32 ? 0 : 1,
              transform: `translate(${x}px, ${y}px) scale(${scale})`,
            };
          });
          animations.push(pencil.animate(frames, { ...timing, fill: "none" }));
          traced = true;
        }
      }
      animations.push(
        node.animate(
          [
            { strokeDasharray: "1 1", strokeDashoffset: "1", fillOpacity: 0 },
            { strokeDasharray: "1 1", strokeDashoffset: "0", fillOpacity: 1 },
          ],
          timing,
        ),
      );
      return;
    }
    animations.push(
      node.animate(
        [
          { clipPath: "inset(0 100% 0 0) fill-box" },
          { clipPath: "inset(0 0% 0 0) fill-box" },
        ],
        timing,
      ),
    );
  });
  return animations;
}

/** Fits an editable vector document into the host's available content region. */
export function CanvasPanel({
  document,
  change,
}: Pick<CanvasPanelConfig, "document" | "change">): ReactElement {
  const drawing = usePanelChange<SVGSVGElement>(change, drawElements);
  const titleId = useId();
  return (
    <div
      className="slot-panel-canvas"
      style={{
        flex: 1,
        minHeight: 0,
        minWidth: 0,
        padding: "8px 12px 12px",
        display: "flex",
        position: "relative",
      }}
    >
      <svg
        ref={drawing}
        role="img"
        aria-labelledby={titleId}
        viewBox={`0 0 ${document.width} ${document.height}`}
        preserveAspectRatio="xMidYMid meet"
        style={{
          width: "100%",
          height: "100%",
          minHeight: 0,
          display: "block",
          borderRadius: 8,
        }}
      >
        <title id={titleId}>{document.title}</title>
        <rect
          width={document.width}
          height={document.height}
          fill={document.background}
        />
        {document.elements.map((element) => (
          <Element key={element.id} element={element} />
        ))}
        <g
          className="drawing-pencil"
          opacity="0"
          aria-hidden="true"
          pointerEvents="none"
          stroke="#413450"
          strokeWidth="2.2"
          strokeLinejoin="round"
        >
          <polygon fill="#ffe4b8" points="0,0 4,-14 14,-4" />
          <polygon fill="#ffcc47" points="4,-14 24,-34 34,-24 14,-4" />
          <polygon fill="#ff8b9e" points="24,-34 30,-40 40,-30 34,-24" />
          <line
            x1="9"
            y1="-10"
            x2="27"
            y2="-28"
            stroke="#fff2ac"
            strokeWidth="3"
          />
          <polygon fill="#413450" points="0,0 2,-5 5,-2" />
        </g>
      </svg>
      {document.elements.length === 0 && (
        <span
          style={{
            position: "absolute",
            inset: 0,
            display: "grid",
            placeItems: "center",
            pointerEvents: "none",
            color: "var(--text-secondary, #94a3b8)",
            fontSize: 12,
          }}
        >
          <span
            style={{
              padding: "6px 10px",
              borderRadius: 6,
              background: "var(--bg-secondary, #1e293b)",
              color: "var(--text-primary, #f1f5f9)",
            }}
          >
            Ask me to draw something
          </span>
        </span>
      )}
    </div>
  );
}
