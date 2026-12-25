import type { RenderData } from "../../components/render-data";
import type { BodyPose } from "../../models/body-pose";
import { Paint, cream, gold, ink, outline, pandaFur, teal } from "./paint";

const wardrobe = {
  hoodie: { sleeve: gold, shoe: "#fe7945" },
  overalls: { sleeve: "#ff869d", shoe: "#fc626d" },
  "lab-coat": { sleeve: outline, shoe: "#6353a4" },
  "red-panda": { sleeve: "#65323e", shoe: "#442638" },
};

const HIP_Y = 234;

export function tipFromHips({ ctx }: Paint, { lean, dip }: BodyPose): void {
  ctx.translate(0, HIP_Y + dip);
  ctx.rotate(lean);
  ctx.translate(0, -HIP_Y);
}

/** Draw both arms, each lifted around its own shoulder. */
function drawArms(
  p: Paint,
  body: BodyPose,
  shoulder: { x: number; y: number },
  draw: () => void,
) {
  p.mirror((side) => {
    // The character faces the viewer, so its left arm is on the right.
    const lift = side === "right" ? body.leftArm : body.rightArm;
    p.ctx.save();
    p.ctx.translate(shoulder.x, shoulder.y);
    p.ctx.rotate(-lift);
    p.ctx.translate(-shoulder.x, -shoulder.y);
    draw();
    p.ctx.restore();
  });
}

/** The shadow and the parts that stay on the ground: legs, shoes and tail. */
export function drawStance(p: Paint, data: RenderData): void {
  const { kind, outfit } = data.appearance;
  const { ctx } = p;
  p.oval(0, 259, 69, 8, "#10112b36");
  // The robot hovers, so its feet move with the torso.
  if (kind === "robot") return;
  const panda = kind === "red-panda";
  if (panda) {
    ctx.save();
    ctx.translate(38, 235);
    // The tail swings against the lean, as a counterweight.
    ctx.rotate(data.breathingOffsetY * 0.09 - data.body.lean * 2.6);
    p.path(
      "M-7 13 C45 21 91 -33 65 -63 C38 -89 29 -49 24 -37 Q16 -17 -8 -12Z",
      pandaFur(data.currentTheme).tail,
      ink,
      4,
    );
    p.path(
      "M35 -61 Q43 -40 72 -41 C74 -69 47 -83 35 -61 M22 -33 Q35 -12 61 -10 L68 -24 Q44 -28 30 -48Z M0 -15 L14 11 L39 1 Q19 -6 15 -25Z",
      "#723341",
      ink,
      0,
    );
    ctx.restore();
  }
  const { shoe } = wardrobe[panda ? "red-panda" : outfit];
  p.mirror(() => {
    p.box(3, 219, 34, 36, 13, panda ? "#562d3b" : "#354465");
    p.box(4, 239, 41, 20, 10, shoe);
    if (!panda) {
      p.box(4, 251, 42, 9, 5, cream);
      p.path("M19 244 l3 -4 M26 244 l3 -4", null, cream, 2.5);
    }
  });
}

/** Everything above the hips except the head. */
export function drawTorso(p: Paint, data: RenderData): void {
  const { ctx } = p;
  ctx.save();
  // A hovering robot bobs twice as far as a chest rises.
  const lift = data.breathingOffsetY * 3;
  if (data.appearance.kind === "robot") {
    ctx.translate(0, lift * 2);
    drawRobotTorso(p, data);
  } else {
    ctx.translate(0, lift);
    drawClothedTorso(p, data);
  }
  ctx.restore();
}

function drawRobotTorso(p: Paint, data: RenderData) {
  p.mirror(() => {
    p.box(10, 219, 25, 25, 11, "#9eafc8");
    p.box(17, 232, 11, 6, 3, teal, ink, 0);
  });
  drawArms(p, data.body, { x: 44, y: 188 }, () => {
    p.oval(51, 204, 13, 22, outline, ink, 3.5);
    p.oval(52, 215, 8, 7, "#65bbd5");
  });
  p.box(
    -43,
    158,
    86,
    73,
    32,
    p.gradient(180, 234, "#ffffff", "#adcfed"),
    ink,
    4,
  );
  p.box(-23, 190, 46, 29, 12, "#223859");
  p.path(
    "M0 212 C-22 199 -6 192 0 200 C6 192 22 199 0 212Z",
    "#ff7589",
    ink,
    0,
  );
}

function drawClothedTorso(p: Paint, data: RenderData) {
  const { kind, outfit } = data.appearance;
  const { skin, eyes } = data.currentTheme.colors;
  const panda = kind === "red-panda";
  const { sleeve } = wardrobe[panda ? "red-panda" : outfit];
  drawArms(p, data.body, { x: 32, y: 182 }, () => {
    p.oval(53, 218, 12, 13, panda ? "#452538" : skin.light, ink, 3);
    p.path("M28 173 Q60 174 66 210 Q57 220 42 216 L24 196Z", sleeve);
    p.path("M44 208 L62 203", null, "#3825484d", 3);
  });
  p.path(
    "M-36 171 Q-49 195 -44 229 Q-43 239 0 239 Q43 239 44 229 Q49 195 36 171Z",
    sleeve,
    ink,
    4,
  );
  p.path("M-42 226 Q0 235 43 225 L42 232 Q0 245 -42 232Z", "#27193b25", ink, 0);
  if (panda) {
    p.oval(0, 214, 27, 21, "#9e4850");
    p.path("M-48 169 L48 169 L42 191 L2 213 Q-26 205 -46 189Z", teal);
    p.path("M30 195 Q57 175 62 196 L46 199 L56 214 Q39 217 30 195Z", teal);
    p.path("M-31 190 Q-9 195 22 192", null, "#207682");
  } else if (outfit === "lab-coat") {
    p.path("M-21 180 L0 222 L21 180Z", teal);
    p.mirror(() =>
      p.path("M20 181 L31 195 L20 198 L24 203 L0 224Z", "#fff", "#8395ba", 2),
    );
    p.path("M0 224 V238", null, "#8395ba", 2);
    p.oval(7, 230, 2, 2, ink);
    p.path(
      "M-34 210 L-34 221 Q-25 230 -16 221 L-16 210Z",
      "#cae6ff",
      "#8395ba",
      2,
    );
    p.path("M-30 209 L-32 201 M-24 209 L-24 203", null, "#9e6cd4", 3);
    p.path(
      "M0 197 Q-19 182 -15 201 Q-12 208 0 200 Q14 211 15 200 Q18 182 0 197Z",
      "#fd677c",
      ink,
      2,
    );
  } else if (outfit === "overalls") {
    p.path(
      "M-33 178 L-22 178 L-19 203 L19 203 L22 178 L33 178 L31 202 L44 216 L43 232 Q0 243 -43 232 L-44 216 L-31 202Z",
      "#7167c6",
    );
    p.mirror(() => p.oval(25, 205, 4, 4, gold, ink, 1.8));
    p.path("M-14 214 H14 V223 Q0 235 -14 223Z", "#a894ec", ink, 2);
    p.path("M0 226 C-16 215 -3 214 0 219 C4 214 16 215 0 226Z", cream, ink, 0);
  } else {
    p.path("M-41 179 Q-51 191 -5 201 L5 201 Q51 191 41 179Z", "#eb8841");
    p.mirror(() => {
      p.path("M9 201 L10 214", null, cream, 4);
      p.oval(10, 214, 2.5, 3, ink);
    });
    p.path("M-26 229 L-17 218 H17 L26 229", null, "#cf7033", 2.5);
    p.oval(31, 201, 6, 6, eyes.iris, ink, 2);
  }
}
