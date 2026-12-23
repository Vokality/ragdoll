import { CalendarCheckIcon } from "@phosphor-icons/react/dist/csr/CalendarCheck";
import { AlarmIcon } from "@phosphor-icons/react/dist/csr/Alarm";
import { TimerIcon } from "@phosphor-icons/react/dist/csr/Timer";
import { LightbulbIcon } from "@phosphor-icons/react/dist/csr/Lightbulb";
import { SmileyIcon } from "@phosphor-icons/react/dist/csr/Smiley";
import { PaletteIcon } from "@phosphor-icons/react/dist/csr/Palette";
import { PuzzlePieceIcon } from "@phosphor-icons/react/dist/csr/PuzzlePiece";
import { PlugsConnectedIcon } from "@phosphor-icons/react/dist/csr/PlugsConnected";
import { SparkleIcon } from "@phosphor-icons/react/dist/csr/Sparkle";
import { ChatsCircleIcon } from "@phosphor-icons/react/dist/csr/ChatsCircle";
import { BooksIcon } from "@phosphor-icons/react/dist/csr/Books";
import { PlugIcon } from "@phosphor-icons/react/dist/csr/Plug";
import { SlidersHorizontalIcon } from "@phosphor-icons/react/dist/csr/SlidersHorizontal";
import { ArrowLeftIcon } from "@phosphor-icons/react/dist/csr/ArrowLeft";
import { CaretRightIcon } from "@phosphor-icons/react/dist/csr/CaretRight";
import { ArrowClockwiseIcon } from "@phosphor-icons/react/dist/csr/ArrowClockwise";
import { ArrowDownIcon } from "@phosphor-icons/react/dist/csr/ArrowDown";
import { GearSixIcon } from "@phosphor-icons/react/dist/csr/GearSix";
import { InfoIcon } from "@phosphor-icons/react/dist/csr/Info";
import { XCircleIcon } from "@phosphor-icons/react/dist/csr/XCircle";
import { WarningIcon } from "@phosphor-icons/react/dist/csr/Warning";
import { CheckCircleIcon } from "@phosphor-icons/react/dist/csr/CheckCircle";
import { XIcon } from "@phosphor-icons/react/dist/csr/X";
import { PaperPlaneTiltIcon } from "@phosphor-icons/react/dist/csr/PaperPlaneTilt";
import { StopIcon } from "@phosphor-icons/react/dist/csr/Stop";
import { EyeIcon } from "@phosphor-icons/react/dist/csr/Eye";
import { EyeSlashIcon } from "@phosphor-icons/react/dist/csr/EyeSlash";
import { ArrowRightIcon } from "@phosphor-icons/react/dist/csr/ArrowRight";
import { ArrowUpRightIcon } from "@phosphor-icons/react/dist/csr/ArrowUpRight";
import { GlobeHemisphereWestIcon } from "@phosphor-icons/react/dist/csr/GlobeHemisphereWest";
import { PaperclipIcon } from "@phosphor-icons/react/dist/csr/Paperclip";
import { FileTextIcon } from "@phosphor-icons/react/dist/csr/FileText";
import { KeyIcon } from "@phosphor-icons/react/dist/csr/Key";

const glyphs = {
  plan: CalendarCheckIcon,
  timer: TimerIcon,
  think: LightbulbIcon,
  profile: SmileyIcon,
  scheduled: AlarmIcon,
  appearance: PaletteIcon,
  extensions: PuzzlePieceIcon,
  connections: PlugsConnectedIcon,
  provider: SparkleIcon,
  data: ChatsCircleIcon,
  library: BooksIcon,
  integrations: PlugIcon,
  features: SlidersHorizontalIcon,
  back: ArrowLeftIcon,
  next: CaretRightIcon,
  retry: ArrowClockwiseIcon,
  latest: ArrowDownIcon,

  settings: GearSixIcon,
  info: InfoIcon,
  error: XCircleIcon,
  warning: WarningIcon,
  success: CheckCircleIcon,
  close: XIcon,
  send: PaperPlaneTiltIcon,
  stop: StopIcon,
  eye: EyeIcon,
  "eye-off": EyeSlashIcon,
  "arrow-right": ArrowRightIcon,
  external: ArrowUpRightIcon,
  globe: GlobeHemisphereWestIcon,
  key: KeyIcon,
  attach: PaperclipIcon,
  file: FileTextIcon,
};

/** Duotone fills the space inside these strokes, so an X or an arrow looks smudged. */
const strokes = new Set<keyof typeof glyphs>([
  "back",
  "next",
  "retry",
  "latest",
  "close",
  "arrow-right",
  "external",
  "attach",
]);

/** Decorative icons inherit the control's color and accessible name. */
export function Icon({
  name,
  size = 18,
  color = "currentColor",
}: {
  name: keyof typeof glyphs;
  size?: number;
  color?: string;
}) {
  const Glyph = glyphs[name];
  const weight =
    name === "stop" ? "fill" : strokes.has(name) ? "bold" : "duotone";
  return (
    <Glyph
      size={size}
      color={color}
      weight={weight}
      aria-hidden="true"
      focusable={false}
      style={{ flexShrink: 0 }}
    />
  );
}
