import type { RenderData } from "../../components/render-data";
import { Paint, cream, gold, ink, pandaFur, teal } from "./paint";

export function drawHuman(p: Paint, data: RenderData): void {
  const { hair, skin } = data.currentTheme.colors;
  const style = data.appearance.hairStyle;
  const hairFill = p.gradient(-98, -5, hair.light, hair.mid);
  if (style === "puffs") {
    p.mirror(() => {
      p.path(
        "M55 -32 C117 -22 129 -68 103 -77 C105 -101 71 -115 58 -99 C33 -104 23 -77 38 -60Z",
        hairFill,
        ink,
        4,
      );
      p.path(
        "M67 -91 Q84 -99 93 -81 M100 -68 Q111 -60 98 -51",
        null,
        "#ffffff33",
        5,
      );
      p.oval(65, -56, 20, 19, "#ff8297", ink, 3);
    });
  }
  if (style !== "bald") p.oval(0, -14, 87, 76, hair.mid, ink, 4);
  p.mirror(() => {
    p.oval(77, 14, 17, 19, skin.light, ink, 4);
    p.path("M79 15 Q85 5 89 14", null, "#923e4b80", 3);
    if (style === "puffs") p.oval(85, 30, 5.5, 5.5, gold, ink, 2);
  });
  p.path(
    "M-80 -9 C-80 -85 80 -85 80 -9 L80 15 C80 54 52 67 0 67 C-52 67 -80 54 -80 15Z",
    p.gradient(18, 74, skin.light, skin.mid),
    ink,
    4,
  );
  p.path(
    "M-75 13 C-72 52 -38 57 1 59 C-48 63 -77 48 -75 13Z",
    "#fff6d655",
    ink,
    0,
  );
  if (style === "bald") return;
  if (style === "puffs") {
    p.path(
      "M-79 6 Q-95 -60 -42 -81 Q37 -110 73 -50 Q91 -28 79 7 Q65 -25 44 -30 Q13 -37 -7 -64 Q-15 -34 -57 -26 Q-72 -20 -79 6Z",
      hairFill,
      ink,
      3.5,
    );
    p.path(
      "M-53 -36 Q-28 -42 -22 -59 M9 -63 Q29 -44 50 -42",
      null,
      "#ffffff26",
      6,
    );
    p.path(
      "M-61 -49 L-54 -41 L-43 -43 L-48 -33 L-42 -24 L-54 -26 L-61 -17 L-62 -29 L-73 -34 L-62 -38Z",
      gold,
      ink,
      2,
    );
    p.path("M48 -32 L61 -24 M53 -40 L66 -32", null, "#ff94ae", 5);
  } else if (style === "swept" || style === "wild") {
    p.path(
      "M-80 8 C-91 -20 -90 -55 -52 -65 Q-32 -107 23 -102 Q10 -94 10 -88 C56 -105 99 -90 91 -59 Q82 -25 24 -38 Q-18 -45 -44 -30 Q-39 -43 -31 -49 Q-68 -48 -80 8Z",
      hairFill,
      ink,
      4,
    );
    p.path(
      "M-50 -59 Q-20 -80 25 -65 Q80 -52 89 -76 Q93 -38 31 -45 Q-27 -58 -50 -59Z",
      hair.dark,
      ink,
      0,
    );
    p.path(
      "M-23 -77 Q-11 -85 4 -86 M32 -81 Q61 -90 75 -76",
      null,
      "#ffffff70",
      6,
    );
  } else if (style === "short") {
    p.path(
      "M-77 2 Q-88 -54 -44 -82 Q0 -100 46 -80 Q88 -54 77 2 Q66 -26 42 -36 Q12 -48 -14 -46 Q-48 -44 -77 2Z",
      hairFill,
      ink,
      3.5,
    );
    p.path("M-46 -56 Q-12 -74 36 -58", null, "#ffffff29", 6);
  } else {
    p.path(
      "M-79 7 Q-105 -34 -70 -61 L-87 -66 Q-72 -81 -47 -78 Q-38 -95 -9 -99 L-14 -86 C28 -108 74 -85 71 -57 Q94 -50 80 7 Q74 -19 49 -35 Q32 -23 2 -30 L14 -43 Q-10 -28 -46 -29 L-34 -41 Q-67 -40 -79 7Z",
      hairFill,
      ink,
      4,
    );
    p.path(
      "M-57 -59 Q-44 -69 -31 -68 M-15 -67 Q12 -84 39 -68",
      null,
      "#ffffff29",
      7,
    );
    p.path(
      "M-56 -41 Q-21 -47 2 -64 Q-10 -47 -27 -40 Q18 -45 39 -65 Q19 -35 -43 -32 L-31 -43Z",
      hair.dark,
      ink,
      0,
    );
  }
}

export function drawRobot(p: Paint, data: RenderData): void {
  const { ctx } = p;
  const { id, colors } = data.currentTheme;
  const signal = id === "default" ? teal : colors.skin.mid;
  const shell =
    id === "default"
      ? p.gradient(-20, 67, "#f6ffff", "#a4bddf")
      : p.gradient(-20, 67, colors.skin.light, colors.skin.mid);
  ctx.save();
  ctx.translate(0, -65);
  ctx.rotate(data.yaw * 0.3 + data.breathingOffsetY * 0.12);
  p.box(-5, -29, 10, 32, 5, "#94b1dc");
  p.oval(0, -30, 13, 13, "#ff657b", ink, 3.5);
  p.oval(-4, -34, 4, 4, "#ffdfc8");
  ctx.restore();
  p.mirror(() => {
    p.box(80, -22, 25, 52, 12, signal, ink, 4);
    p.path("M98 -9 V7", null, "#ffffffa6", 4);
    p.box(76, -26, 16, 59, 8, "#7c97c4");
  });
  p.box(-87, -72, 174, 138, 49, shell, ink, 4);
  p.box(-74, -48, 148, 100, 36, "#58709d", ink, 3);
  p.box(
    -71,
    -43,
    142,
    93,
    33,
    p.gradient(-48, 34, "#293757", "#101b35"),
    ink,
    2,
  );
  p.path("M-58 -22 Q-51 -35 -35 -35 L-10 -35", null, "#ffffff24", 5);
  p.path("M-49 -57 Q-42 -62 -28 -62", null, "#fff", 5);
  p.mirror(() => p.oval(47, 54, 2.5, 2.5, "#57739c"));
}

export function drawPanda(p: Paint, data: RenderData): void {
  const fur = pandaFur(data.currentTheme).face;
  p.mirror(() => {
    p.path("M33 -54 Q74 -109 92 -87 Q106 -60 78 -17Z", cream, ink, 4);
    p.path("M51 -49 Q86 -93 84 -65 L77 -34Z", "#63313e", ink, 2);
  });
  p.path(
    "M-81 -13 Q-65 -65 -17 -69 L-23 -80 Q-3 -81 6 -71 L21 -79 L18 -69 Q67 -63 81 -13 L97 1 L90 6 L102 22 L91 24 Q75 66 0 68 Q-75 66 -91 24 L-102 22 L-90 6 L-97 1Z",
    fur,
    ink,
    4,
  );
  p.mirror(() => {
    p.path(
      "M-1 30 C18 18 17 -10 41 -14 Q69 -16 72 0 L84 1 L80 10 L94 19 L84 21 Q74 60 -1 64Z",
      cream,
      ink,
      0,
    );
    p.path("M23 13 C38 19 45 -8 58 4 Q68 16 57 42 Q42 31 23 29Z", fur, ink, 0);
    p.path("M29 -50 Q38 -63 51 -47 Q38 -51 29 -43Z", cream, ink, 0);
  });
  p.oval(0, 33, 35, 25, cream);
}
