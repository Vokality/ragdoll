import { SceneSurface } from "./scene-surface.js";
import { ArrowsOutSimpleIcon } from "@phosphor-icons/react/dist/csr/ArrowsOutSimple";
import { ArrowsInSimpleIcon } from "@phosphor-icons/react/dist/csr/ArrowsInSimple";
import { Landscape } from "./panel-scene.js";
import { XIcon } from "@phosphor-icons/react/dist/csr/X";
import { CheckIcon as CheckGlyph } from "@phosphor-icons/react/dist/csr/Check";
import { CaretRightIcon } from "@phosphor-icons/react/dist/csr/CaretRight";
/**
 * SlotPanel - Renders an extension UI slot's panel as a bottom sheet.
 *
 * Supports serializable list-based panels with items, sections, and actions.
 */

import {
  createContext,
  createElement,
  useContext,
  useState,
  useRef,
  useEffect,
  useLayoutEffect,
  useCallback,
  useId,
  type CSSProperties,
  type FormEvent,
  type ReactElement,
  type ReactNode,
} from "react";
import { SLOT_ANSWER_MAX_LENGTH } from "../slot-actions.js";
import { initialFormValues, parseFormValues } from "../form.js";
import { FormFields } from "./form-fields.js";
import { usePanelChange } from "./use-panel-change.js";
import { CanvasPanel } from "./canvas-panel.js";
import { downloadCanvasSvg } from "./download-canvas.js";
import { RenderBoundary } from "./render-boundary.js";
import {
  pendingControl,
  useControlState,
  usePanelAction,
} from "./use-panel-action.js";
import { useSlotState } from "./hooks.js";
import { getSlotIcon } from "./slot-icons.js";
import type {
  PresetIconName,
  SlotPanelProps,
  PanelConfig,
  PanelFrame,
  ListPanelConfig,
  GridPanelConfig,
  CardsPanelConfig,
  DocumentPanelConfig,
  FormPanelConfig,
  CardsPanelResult,
  GridPanelCell,
  GridPanelResult,
  ListPanelItem,
  ListPanelSection,
  PanelAction,
} from "./types.js";

// =============================================================================
// Animation Constants
// =============================================================================

const ANIMATION_DURATION = 250;
const CHECKBOX_SIZE = "22px";
/** Where focus goes when the focused control disappears, best choice first. */
const focusFallbacks = [
  ".slot-panel-document-content",
  ".slot-panel-answer-input:not(:disabled)",
  "footer button:not(:disabled)",
  ".slot-panel-item-clickable",
  ".slot-panel-close",
];

// =============================================================================
// Main SlotPanel Component
// =============================================================================

/**
 * Panel component for an extension UI slot.
 *
 * Renders as a bottom sheet with the slot's panel configuration.
 * The panel contract is serializable so it can cross process boundaries.
 */
export function SlotPanel({ slot, onClose }: SlotPanelProps): ReactElement {
  const state = useSlotState(slot);

  return (
    <PanelIcon value={slot.icon}>
      <SlotPanelBase isOpen={true} onClose={onClose} panel={state.panel} />
    </PanelIcon>
  );
}

const SizeControl = createContext<ReactNode>(null);
/** The owning slot's icon. A panel rendered without a slot has none. */
const PanelIcon = createContext<PresetIconName | null>(null);

/** Hosts that opt into resizing style the data-expanded state without moving the card. */
export function InlineSlotPanel({
  slot,
  onClose,
  resizable = false,
}: SlotPanelProps & { resizable?: boolean }): ReactElement {
  const [expanded, setExpanded] = useState(false);
  const sizeButton = useRef<HTMLButtonElement>(null);
  const dismiss = useCallback(() => {
    if (resizable && expanded) {
      setExpanded(false);
      sizeButton.current?.focus({ preventScroll: true });
    } else onClose();
  }, [resizable, expanded, onClose]);
  const resizeLabel = expanded ? "Restore card size" : "Enlarge card";
  const sizeControl = resizable ? (
    <button
      type="button"
      ref={sizeButton}
      className="slot-panel-icon-button slot-panel-resize"
      title={resizeLabel}
      aria-label={resizeLabel}
      onClick={() => setExpanded((value) => !value)}
    >
      {expanded ? (
        <ArrowsInSimpleIcon size={18} weight="bold" aria-hidden="true" />
      ) : (
        <ArrowsOutSimpleIcon size={18} weight="bold" aria-hidden="true" />
      )}
    </button>
  ) : null;
  const state = useSlotState(slot);
  const panelRoot = useRef<HTMLElement>(null);
  const lastFocused = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const previous = lastFocused.current;
    if (
      !previous ||
      previous.isConnected ||
      document.activeElement !== document.body
    )
      return;
    for (const selector of focusFallbacks) {
      const next = panelRoot.current?.querySelector<HTMLElement>(selector);
      if (!next) continue;
      next.focus({ preventScroll: true });
      return;
    }
  }, [state.panel]);
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing)
        return;
      if (document.querySelector("dialog[open]")) return;
      event.preventDefault();
      dismiss();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [dismiss]);
  return (
    <section
      className="inline-slot-panel"
      data-expanded={resizable && expanded}
      ref={panelRoot}
      onFocusCapture={(event) => {
        lastFocused.current = event.target;
      }}
      onBlurCapture={(event) => {
        if (
          event.relatedTarget &&
          !event.currentTarget.contains(event.relatedTarget)
        )
          lastFocused.current = null;
      }}
      aria-label={state.panel.title}
      onKeyDown={(event) => {
        if (
          event.key === "Escape" &&
          !event.defaultPrevented &&
          !event.nativeEvent.isComposing &&
          !event.currentTarget.querySelector("dialog[open]")
        ) {
          event.stopPropagation();
          dismiss();
        }
      }}
    >
      <style href="ragdoll-slot-panel" precedence="default">
        {panelStyles}
      </style>
      <PanelIcon value={slot.icon}>
        <SizeControl value={sizeControl}>
          <PanelContent panel={state.panel} onClose={onClose} />
        </SizeControl>
      </PanelIcon>
    </section>
  );
}

/**
 * A panel in the flow of a conversation. It has no close button, and it grows
 * with its content up to a limit instead of filling a fixed card.
 */
export function EmbeddedPanel({
  panel,
  icon = null,
}: {
  panel: PanelConfig;
  icon?: PresetIconName | null;
}): ReactElement {
  return (
    <section
      className="inline-slot-panel embedded-slot-panel"
      data-panel={panel.type}
      aria-label={panel.title}
    >
      <style href="ragdoll-slot-panel" precedence="default">
        {panelStyles}
      </style>
      <PanelIcon value={icon}>
        <PanelContent panel={panel} />
      </PanelIcon>
    </section>
  );
}

function CanvasControls({
  panel,
}: {
  panel: Extract<PanelConfig, { type: "canvas" }>;
}) {
  const viewer = useRef<HTMLDialogElement>(null);
  const [expanded, setExpanded] = useState(false);
  return (
    <>
      <ActionButton
        action={{
          id: "export-svg",
          label: "Export SVG",
          onClick: () => downloadCanvasSvg(panel.document),
        }}
      />
      <button
        type="button"
        className="slot-panel-action"
        onClick={() => {
          viewer.current?.showModal();
          setExpanded(true);
        }}
      >
        Expand
      </button>
      <dialog
        ref={viewer}
        className="slot-drawing-viewer"
        aria-label={panel.title}
        onClose={() => setExpanded(false)}
        onKeyDown={(event) => event.stopPropagation()}
      >
        <header>
          <h2 style={styles.title}>{panel.title}</h2>
          <button
            type="button"
            aria-label="Close drawing"
            className="slot-panel-icon-button"
            onClick={() => viewer.current?.close()}
          >
            <CloseIcon />
          </button>
        </header>
        {expanded && (
          <CanvasPanel document={panel.document} change={panel.change} />
        )}
      </dialog>
    </>
  );
}

interface PanelContentProps {
  panel: PanelConfig;
  onClose?: () => void;
}

/** A panel that cannot be drawn keeps its title and close button. */
function PanelContent({ panel, onClose }: PanelContentProps) {
  return (
    <RenderBoundary
      resetOn={panel}
      fallback={
        <PanelLayout panel={{ title: panel.title }} onClose={onClose}>
          <div className="slot-panel-body" role="alert">
            <EmptyState message="This card couldn’t be shown." />
          </div>
        </PanelLayout>
      }
    >
      <PanelRenderer panel={panel} onClose={onClose} />
    </RenderBoundary>
  );
}

function PanelRenderer({ panel, onClose }: PanelContentProps) {
  switch (panel.type) {
    case "scene": {
      const frame = { ...panel, actions: undefined };
      return (
        <PanelLayout panel={frame} onClose={onClose}>
          <SceneSurface panel={panel} />
        </PanelLayout>
      );
    }
    case "canvas":
      return (
        <PanelLayout
          panel={panel}
          onClose={onClose}
          input={<CanvasControls panel={panel} />}
        >
          <CanvasPanel document={panel.document} change={panel.change} />
        </PanelLayout>
      );
    case "form":
      return <FormPanel key={panel.formId} config={panel} onClose={onClose} />;
    case "document":
      return <DocumentPanel config={panel} onClose={onClose} />;
    case "list":
      return <ListPanel config={panel} onClose={onClose} />;
    case "grid":
      return <GridPanel config={panel} onClose={onClose} />;
    case "cards":
      return (
        <CardsPanel
          key={panel.card.attemptId}
          config={panel}
          onClose={onClose}
        />
      );
  }
}

/** One layout owns all fixed regions; renderers contribute only body and input. */
function PanelLayout({
  panel,
  onClose,
  children,
  input,
  pending = false,
}: {
  panel: PanelFrame;
  onClose?: () => void;
  children: ReactNode;
  input?: ReactNode;
  pending?: boolean;
}) {
  const sizeControl = useContext(SizeControl);
  const progress = panel.progress;
  return (
    <>
      <header className="slot-panel-header" style={styles.header}>
        <div className="slot-panel-heading">
          <h2 style={styles.title}>{panel.title}</h2>
          {panel.status && (
            <span
              className={`slot-panel-status slot-panel-status-${panel.status.tone ?? "default"}`}
              role="status"
            >
              {panel.status.label}
            </span>
          )}
          {progress && (
            <div
              className="slot-panel-progress"
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={progress.total}
              aria-valuenow={progress.current}
              aria-label={progress.label ?? "Progress"}
            >
              <span>
                {progress.label ?? "Progress"} · {progress.current}/
                {progress.total}
              </span>
              <span className="slot-panel-progress-track">
                <span
                  style={{
                    width: `${progress.total > 0 ? Math.min(100, Math.max(0, (progress.current / progress.total) * 100)) : 0}%`,
                  }}
                />
              </span>
            </div>
          )}
        </div>
        {sizeControl}
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            className="slot-panel-icon-button slot-panel-close"
            aria-label="Close"
          >
            <CloseIcon />
          </button>
        )}
      </header>
      {children}
      {(input || !!panel.actions?.length) && (
        <footer className="slot-panel-footer" aria-label="Panel controls">
          {input}
          {panel.actions?.map((action) => (
            <ActionButton
              key={action.id}
              action={action}
              forceDisabled={pending}
            />
          ))}
        </footer>
      )}
    </>
  );
}

// =============================================================================
// Base Panel Component (for direct use without slot)
// =============================================================================

interface SlotPanelBaseProps {
  isOpen: boolean;
  onClose: () => void;
  panel: PanelConfig;
}

/**
 * Base panel component that can be used directly with a panel config.
 */
export function SlotPanelBase({
  isOpen,
  onClose,
  panel,
}: SlotPanelBaseProps): ReactElement | null {
  const [mounted, setMounted] = useState(isOpen);
  const dialogRef = useRef<HTMLDialogElement>(null);

  // Mount immediately when opened; keep rendering through the exit animation.
  if (isOpen && !mounted) {
    setMounted(true);
  }

  useEffect(() => {
    if (isOpen || !mounted) return;
    const timer = setTimeout(() => {
      setMounted(false);
    }, ANIMATION_DURATION);
    return () => clearTimeout(timer);
  }, [isOpen, mounted]);

  const handleClose = useCallback(() => {
    onClose();
  }, [onClose]);

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!mounted || !dialog) return;
    const previousFocus = document.activeElement;
    dialog.setAttribute("closedby", "any");
    dialog.showModal();
    return () => {
      dialog.close();
      // React may detach the dialog before cleanup, bypassing the browser's
      // normal close-time focus restoration.
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) {
        previousFocus.focus({ preventScroll: true });
      }
    };
  }, [mounted]);

  if (!mounted) {
    return null;
  }

  const isExiting = !isOpen;

  return (
    <>
      <style href="ragdoll-slot-panel" precedence="default">
        {panelStyles}
      </style>

      {/* Sheet */}
      <dialog
        ref={dialogRef}
        className={`slot-panel-sheet ${panel.type === "grid" ? "slot-panel-sheet-grid" : ""} ${panel.type === "cards" ? "slot-panel-sheet-cards" : ""} ${isExiting ? "exiting" : ""}`}
        aria-label={panel.title}
        onCancel={(event) => {
          event.preventDefault();
          event.stopPropagation();
          if (isOpen) handleClose();
        }}
      >
        {/* Handle */}
        <div style={styles.handleWrapper}>
          <div style={styles.handle} />
        </div>

        <PanelContent panel={panel} onClose={handleClose} />
      </dialog>
    </>
  );
}

function EmptyState({ message }: { message: string }) {
  const icon = useContext(PanelIcon);
  return (
    <div className="slot-panel-empty">
      {icon && (
        <span className="slot-panel-empty-icon" aria-hidden="true">
          {createElement(getSlotIcon(icon), { size: 28 })}
        </span>
      )}
      <p>{message}</p>
    </div>
  );
}

// =============================================================================
// Form Panel Renderer
// =============================================================================

function FormPanel({
  config,
  onClose,
}: {
  config: FormPanelConfig;
  onClose?: () => void;
}) {
  const formId = useId();
  const form = useRef<HTMLFormElement>(null);
  const [values, setValues] = useState(() => initialFormValues(config.fields));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const submission = usePanelAction();
  const failure = useRef<HTMLParagraphElement>(null);
  // The end of a long form is out of sight on a compact card.
  useEffect(() => {
    if (submission.error) failure.current?.scrollIntoView({ block: "nearest" });
  }, [submission.error]);
  const { onSubmit } = config;
  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!onSubmit) return;
    const result = parseFormValues(config.fields, values);
    setErrors(result.success ? {} : result.errors);
    if (result.success) {
      void submission.run(() => onSubmit(result.values));
      return;
    }
    const first = Object.keys(config.fields).find((key) => result.errors[key]);
    if (first)
      form.current
        ?.querySelector<HTMLElement>(`[data-field="${CSS.escape(first)}"]`)
        ?.focus();
  };
  return (
    <PanelLayout
      panel={config}
      onClose={onClose}
      pending={submission.pending}
      input={
        <button
          type="submit"
          form={formId}
          className="slot-panel-action"
          data-variant="primary"
          disabled={!onSubmit}
          {...pendingControl(submission.pending)}
        >
          {submission.pending ? "Sending…" : (config.submitLabel ?? "Submit")}
        </button>
      }
    >
      <form
        id={formId}
        ref={form}
        noValidate
        className="slot-panel-body slot-panel-form"
        style={styles.content}
        onSubmit={handleSubmit}
      >
        {config.message && (
          <p className="slot-panel-form-message">{config.message}</p>
        )}
        <FormFields
          fields={config.fields}
          values={values}
          errors={errors}
          disabled={!onSubmit}
          onChange={(key, value) =>
            setValues((current) => {
              const next = { ...current };
              if (value === undefined) delete next[key];
              else next[key] = value;
              return next;
            })
          }
        />
        {submission.error && (
          <p ref={failure} className="slot-panel-error" role="alert">
            {submission.error}
          </p>
        )}
      </form>
    </PanelLayout>
  );
}

// =============================================================================
// Document Panel Renderer
// =============================================================================

interface DocumentPanelProps {
  config: DocumentPanelConfig;
  onClose?: () => void;
}

function DocumentPanel({ config, onClose }: DocumentPanelProps) {
  const hasBody = config.body.length > 0;
  return (
    <PanelLayout panel={config} onClose={onClose}>
      <div
        tabIndex={0}
        className="slot-panel-body slot-panel-document-content"
        style={styles.content}
      >
        {hasBody ? (
          <article
            className="slot-panel-document-body"
            style={styles.documentBody}
            aria-label={config.title}
          >
            {config.body}
          </article>
        ) : (
          <EmptyState message={config.emptyMessage ?? "No note yet"} />
        )}
      </div>
    </PanelLayout>
  );
}

// =============================================================================
// Cards Panel Renderer
// =============================================================================

interface CardsPanelProps {
  config: CardsPanelConfig;
  onClose?: () => void;
}

function useCardAnswer(config: CardsPanelConfig) {
  const [draft, setDraft] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const submitting = useRef(false);
  const accepting =
    config.card.face === "front" &&
    typeof config.onSubmitAnswer === "function" &&
    config.answerInput?.disabled !== true;

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!accepting || !config.onSubmitAnswer || submitting.current) return;
    const answer = draft.trim();
    if (!answer) return;
    submitting.current = true;
    setPending(true);
    setError("");
    try {
      await config.onSubmitAnswer(answer);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      submitting.current = false;
      setPending(false);
    }
  };
  return { draft, setDraft, pending, error, accepting, handleSubmit };
}

// Keyed by attemptId in PanelContent: late results only update their own attempt.
function CardsPanel({ config, onClose }: CardsPanelProps) {
  const { card } = config;
  const { draft, setDraft, pending, error, accepting, handleSubmit } =
    useCardAnswer(config);
  const submitState = useControlState(
    !accepting || pending || draft.trim().length === 0,
    pending,
  );

  return (
    <PanelLayout
      panel={config}
      onClose={onClose}
      // Once the card turns over the answer is in, so rating can start.
      pending={pending && card.face === "front"}
      input={
        card.face === "front" && config.answerInput ? (
          <form style={styles.answerForm} onSubmit={handleSubmit}>
            <input
              type="text"
              value={draft}
              onChange={(event) => {
                setDraft(event.currentTarget.value);
              }}
              placeholder={config.answerInput.placeholder ?? "Type your answer"}
              maxLength={Math.min(
                config.answerInput.maxLength ?? SLOT_ANSWER_MAX_LENGTH,
                SLOT_ANSWER_MAX_LENGTH,
              )}
              disabled={!accepting}
              // Disabling the field while it checks would drop focus.
              readOnly={pending}
              className="slot-panel-input slot-panel-answer-input"
              aria-label="Answer"
              autoComplete="off"
            />
            <button
              type="submit"
              {...submitState}
              className="slot-panel-action"
              data-variant="primary"
            >
              {config.answerInput.submitLabel ?? "Check"}
            </button>
          </form>
        ) : null
      }
    >
      <div
        className="slot-panel-body slot-panel-cards-content"
        style={styles.cardsContent}
      >
        {error ? (
          <p className="slot-panel-error" role="alert">
            {error}
          </p>
        ) : null}
        <div
          key={card.attemptId}
          className={`slot-panel-flip-scene ${card.face === "back" ? "flipped" : ""}`}
          style={styles.flipScene}
        >
          <div className="slot-panel-flip-card" style={styles.flipCard}>
            <div
              className="slot-panel-flip-face slot-panel-flip-front"
              style={styles.flipFace}
              tabIndex={card.face === "front" ? 0 : -1}
              aria-hidden={card.face !== "front"}
            >
              <p style={styles.cardFaceText}>{card.front}</p>
            </div>
            <div
              className="slot-panel-flip-face slot-panel-flip-back"
              style={styles.flipFace}
              tabIndex={card.face === "back" ? 0 : -1}
              aria-hidden={card.face !== "back"}
            >
              <div>
                <p style={styles.cardQuestionText}>{card.front}</p>
                <p style={styles.cardFaceText}>{card.back}</p>
              </div>
            </div>
          </div>
        </div>

        {card.face === "back" && config.result ? (
          <CardsResultBanner result={config.result} />
        ) : null}
      </div>
    </PanelLayout>
  );
}

interface CardsResultBannerProps {
  result: CardsPanelResult;
}

function CardsResultBanner({ result }: CardsResultBannerProps) {
  return (
    <div
      className={`slot-panel-cards-result slot-panel-cards-result-${result.status}`}
      style={styles.cardsResult}
      role="status"
      aria-live="polite"
    >
      <strong style={styles.cardsResultTitle}>{result.title}</strong>
      {result.message ? (
        <span style={styles.cardsResultMessage}>{result.message}</span>
      ) : null}
    </div>
  );
}

// =============================================================================
// Grid Panel Renderer
// =============================================================================

interface GridPanelProps {
  config: GridPanelConfig;
  onClose?: () => void;
}

function animateMarks(nodes: Element[]) {
  return nodes.map((node) =>
    node.animate(
      [
        { transform: "scale(.62) rotate(-8deg)" },
        { transform: "scale(1.12) rotate(3deg)", offset: 0.6 },
        { transform: "scale(1)" },
      ],
      { duration: 300, easing: "ease-out" },
    ),
  );
}

function GridPanel({ config, onClose }: GridPanelProps) {
  // One move at a time. A square is too small for a message, so the board shows it.
  const move = usePanelAction();
  const grid = usePanelChange<HTMLDivElement>(config.change, animateMarks);
  const { emptyMessage, columns, cells, result } = config;
  const hasVisibleGrid = cells.some(
    (cell) =>
      cell.label.trim().length > 0 || typeof cell.onClick === "function",
  );

  return (
    <PanelLayout panel={config} onClose={onClose}>
      <div
        ref={grid}
        className="slot-panel-body slot-panel-grid-content"
        style={styles.gridContent}
      >
        <div className="slot-panel-grid-viewport" style={styles.gridViewport}>
          {result && !config.retainGridOnResult ? (
            <GridResult result={result} />
          ) : !hasVisibleGrid ? (
            <div className="slot-panel-grid-empty">
              <EmptyState message={emptyMessage ?? "No cells"} />
            </div>
          ) : (
            <div
              className="slot-panel-grid"
              style={{
                ...styles.grid,
                gridTemplateColumns: `repeat(${columns}, var(--cell-size))`,
                gridAutoRows: "var(--cell-size)",
                ["--slot-panel-grid-columns" as string]: String(columns),
                ["--slot-panel-grid-rows" as string]: String(
                  Math.max(1, Math.ceil(cells.length / columns)),
                ),
              }}
            >
              {cells.map((cell, index) => (
                <GridCell
                  key={cell.id}
                  cell={cell}
                  index={index}
                  pending={move.pending}
                  onSelect={move.run}
                />
              ))}
            </div>
          )}
        </div>
        {move.error ? (
          <p className="slot-panel-error" role="alert">
            {move.error}
          </p>
        ) : null}
      </div>
    </PanelLayout>
  );
}

interface GridResultProps {
  result: GridPanelResult;
}

function GridResult({ result }: GridResultProps) {
  const symbol =
    result.status === "success" ? "✓" : result.status === "error" ? "×" : "–";

  return (
    <div
      className="slot-panel-grid-result"
      style={styles.gridResult}
      role="status"
      aria-live="polite"
    >
      <span
        className={`slot-panel-grid-result-symbol slot-panel-grid-result-symbol-${result.status}`}
        style={styles.gridResultSymbol}
        aria-hidden="true"
      >
        {symbol}
      </span>
      <h3 style={styles.gridResultTitle}>{result.title}</h3>
      {result.message ? (
        <p style={styles.gridResultMessage}>{result.message}</p>
      ) : null}
    </div>
  );
}

interface GridCellProps {
  cell: GridPanelCell;
  index: number;
  pending: boolean;
  onSelect: ReturnType<typeof usePanelAction>["run"];
}

function GridCell({ cell, index, pending, onSelect }: GridCellProps) {
  const clickable = typeof cell.onClick === "function" && !cell.disabled;
  const state = useControlState(!clickable, clickable && pending);

  return (
    <button
      type="button"
      className="slot-panel-grid-cell"
      data-status={cell.status}
      onClick={clickable ? () => void onSelect(cell.onClick) : undefined}
      {...state}
      aria-label={
        cell.ariaLabel ??
        (cell.sublabel
          ? `${cell.label} ${cell.sublabel}`
          : cell.label || `Cell ${index + 1}`)
      }
    >
      <span data-change-id={cell.id} style={styles.gridCellLabel}>
        {cell.label || "\u00A0"}
      </span>
      {cell.sublabel && (
        <span style={styles.gridCellSublabel}>{cell.sublabel}</span>
      )}
    </button>
  );
}

// =============================================================================
// List Panel Renderer
// =============================================================================

interface ListPanelProps {
  config: ListPanelConfig;
  onClose?: () => void;
}

function ListEntry({
  entry,
  submit,
}: {
  entry: NonNullable<ListPanelConfig["entry"]>;
  submit: ListPanelConfig["onSubmit"];
}) {
  const [text, setText] = useState("");
  const action = usePanelAction();
  const form = useRef<HTMLFormElement>(null);
  const field = useRef<HTMLInputElement>(null);
  return (
    <>
      <form
        ref={form}
        className="slot-entry"
        onSubmit={(e) => {
          e.preventDefault();
          if (!submit || !text.trim()) return;
          void action
            .run(async () => {
              await submit(text.trim());
              setText("");
            })
            .then(() => {
              // The user may have moved on while this was saving.
              if (form.current?.contains(document.activeElement))
                field.current?.focus();
            });
        }}
      >
        <input
          ref={field}
          className="slot-panel-input"
          aria-label={entry.placeholder}
          placeholder={entry.placeholder}
          value={text}
          readOnly={action.pending}
          disabled={!submit}
          maxLength={entry.maxLength}
          onChange={(e) => setText(e.target.value)}
        />
        <button
          type="submit"
          className="slot-panel-action"
          data-variant="primary"
          disabled={!submit || (!text.trim() && !action.pending)}
          {...pendingControl(action.pending)}
        >
          {action.pending ? "Working…" : entry.label}
        </button>
      </form>
      {action.error && (
        <p className="slot-panel-error" role="alert">
          {action.error}
        </p>
      )}
    </>
  );
}
function ListPanel({ config, onClose }: ListPanelProps) {
  const { emptyMessage, items, sections } = config;

  const hasItems =
    (items && items.length > 0) ||
    (sections && sections.some((s) => s.items.length > 0));

  return (
    <PanelLayout panel={config} onClose={onClose}>
      {/* Content */}
      <div className="slot-panel-body" style={styles.content}>
        {config.scene && <Landscape scene={config.scene} />}
        {config.entry && (
          <ListEntry
            key={config.entry.id}
            entry={config.entry}
            submit={config.onSubmit}
          />
        )}
        {!hasItems && !config.scene && (emptyMessage || !config.entry) ? (
          <EmptyState message={emptyMessage ?? "No items"} />
        ) : sections ? (
          // Render sections
          sections.map((section) => (
            <PanelSection key={section.id} section={section} />
          ))
        ) : items ? (
          // Render flat list
          <ul style={styles.itemList}>
            {items.map((item, index) => (
              <PanelItem key={item.id} item={item} index={index} />
            ))}
          </ul>
        ) : null}
      </div>
    </PanelLayout>
  );
}

// =============================================================================
// Panel Section Component
// =============================================================================

interface PanelSectionProps {
  section: ListPanelSection;
}

function PanelSection({ section }: PanelSectionProps) {
  const [isCollapsed, setIsCollapsed] = useState(
    section.defaultCollapsed ?? false,
  );

  return (
    <section style={styles.section} aria-label={section.title}>
      <div style={styles.sectionHeader}>
        <h3 style={styles.sectionTitle}>
          {section.collapsible ? (
            <button
              type="button"
              aria-expanded={!isCollapsed}
              className="slot-panel-disclosure"
              onClick={() => setIsCollapsed((current) => !current)}
            >
              <CaretRightIcon
                size={12}
                weight="bold"
                aria-hidden="true"
                focusable={false}
              />
              {section.title} ({section.items.length})
            </button>
          ) : (
            <>
              {section.title} ({section.items.length})
            </>
          )}
        </h3>
        {section.actions && (
          <div style={styles.sectionActions}>
            {section.actions.map((action) => (
              <ActionButton
                key={action.id}
                action={action}
                appearance="section"
              />
            ))}
          </div>
        )}
      </div>

      {!isCollapsed && (
        <ul style={styles.itemList}>
          {section.items.map((item, index) => (
            <PanelItem key={item.id} item={item} index={index} />
          ))}
        </ul>
      )}
    </section>
  );
}

// =============================================================================
// Panel Item Component
// =============================================================================

interface PanelItemProps {
  item: ListPanelItem;
  index: number;
}

function PanelItem({ item, index }: PanelItemProps) {
  const interaction = usePanelAction();
  const Content = item.onClick ? "button" : "div";

  return (
    <li
      className="slot-panel-item"
      data-status={item.status}
      style={{ animationDelay: `${Math.min(index, 8) * 40}ms` }}
    >
      {item.checkable && (
        <button
          onClick={() => void interaction.run(item.onToggle)}
          type="button"
          disabled={!item.onToggle}
          {...pendingControl(interaction.pending)}
          className="slot-panel-checkbox"
          data-checked={item.checked === true}
          aria-label={`Mark ${item.label} as ${item.checked ? "incomplete" : "complete"}`}
        >
          {item.checked && <CheckIcon />}
        </button>
      )}

      {item.mediaUrl && (
        <img
          src={item.mediaUrl}
          alt={item.mediaAlt ?? ""}
          style={styles.itemMedia}
        />
      )}

      <Content
        {...(item.onClick
          ? { type: "button" as const, ...pendingControl(interaction.pending) }
          : {})}
        className={`slot-panel-item-content${item.onClick ? " slot-panel-item-clickable" : ""}`}
        onClick={
          item.onClick ? () => void interaction.run(item.onClick) : undefined
        }
      >
        <span
          style={{
            ...styles.itemLabel,
            lineHeight: item.checkable ? CHECKBOX_SIZE : "1.4",
            ...(item.emphasis === "metric"
              ? {
                  fontFamily: "var(--font-display, inherit)",
                  fontSize: 32,
                  lineHeight: 1.05,
                  fontWeight: 600,
                  fontVariantNumeric: "tabular-nums",
                }
              : {}),
            ...(item.checked && styles.itemLabelChecked),
          }}
        >
          {item.label}
        </span>
        {item.sublabel && (
          <span style={styles.itemSublabel}>{item.sublabel}</span>
        )}
        {item.progress && (
          <progress
            className="slot-item-progress"
            aria-label={item.progress.label ?? "Progress"}
            value={item.progress.current}
            max={item.progress.total}
          />
        )}
        {item.actionLabel && item.onClick && (
          <span className="slot-item-action">
            {interaction.pending ? "Working…" : item.actionLabel}
          </span>
        )}
        {interaction.error ? (
          <span className="slot-panel-error" role="alert">
            {interaction.error}
          </span>
        ) : null}
      </Content>
    </li>
  );
}

// =============================================================================
// Action Button Component
// =============================================================================

interface ActionButtonProps {
  action: PanelAction;
  forceDisabled?: boolean;
  appearance?: "panel" | "section";
}

function ActionButton({
  action,
  forceDisabled = false,
  appearance = "panel",
}: ActionButtonProps) {
  const interaction = usePanelAction();
  const disabled = action.disabled === true || forceDisabled;
  const state = useControlState(disabled, interaction.pending);

  return (
    <>
      <button
        type="button"
        onClick={
          disabled ? undefined : () => void interaction.run(action.onClick)
        }
        {...state}
        className={
          appearance === "section"
            ? "slot-panel-section-action"
            : "slot-panel-action"
        }
        data-variant={action.variant}
      >
        {action.label}
      </button>
      {interaction.error ? (
        <p className="slot-panel-error" role="alert">
          {interaction.error}
        </p>
      ) : null}
    </>
  );
}

// =============================================================================
// Icons
// =============================================================================

function CloseIcon() {
  return <XIcon size={18} weight="bold" aria-hidden="true" focusable={false} />;
}

function CheckIcon() {
  return (
    <CheckGlyph size={14} weight="bold" aria-hidden="true" focusable={false} />
  );
}

// =============================================================================
// CSS Styles (as string for animations)
// =============================================================================

/** Includes a control that is only kept enabled so it can hold focus. */
const UNAVAILABLE = `:is(:disabled, [aria-disabled="true"]:not([aria-busy="true"]))`;

const panelStyles = `
  @keyframes slotPanelSlideUp {
    from {
      transform: translateY(100%);
    }
    to {
      transform: translateY(0);
    }
  }

  @keyframes slotPanelSlideDown {
    from {
      transform: translateY(0);
    }
    to {
      transform: translateY(100%);
    }
  }

  @keyframes slotPanelBackdropFadeIn {
    from {
      opacity: 0;
    }
    to {
      opacity: 1;
    }
  }

  @keyframes slotPanelBackdropFadeOut {
    from {
      opacity: 1;
    }
    to {
      opacity: 0;
    }
  }

  @keyframes slotPanelItemFadeIn {
    from {
      opacity: 0;
      transform: translateY(8px);
    }
    to {
      opacity: 1;
      transform: translateY(0);
    }
  }

  @keyframes slotPanelBusy {
    from {
      opacity: 1;
    }
    to {
      opacity: 0.6;
    }
  }

  @keyframes slotPanelResultEnter {
    from {
      opacity: 0;
      transform: translateY(8px) scale(0.96);
    }
    to {
      opacity: 1;
      transform: translateY(0) scale(1);
    }
  }

  .inline-slot-panel {
  --slot-panel-title-size: 16px;
  --slot-panel-content-padding: 12px 14px;
  --slot-panel-result-padding: 12px;
  --slot-panel-result-symbol-size: 48px;
  --slot-panel-result-icon-size: 28px;
  --slot-panel-result-title-size: 20px;
  --slot-panel-result-gap: 10px;
    display: flex;
    flex-direction: column;
    height: 100%;
    min-height: 0;
  }


  .slot-item-progress { width:100%; height:6px; appearance:none;accent-color:var(--accent,#6846c8); margin-top:3px; }
  .slot-item-progress::-webkit-progress-bar {background:var(--bg-tertiary,#ece6fc); border-radius:6px}
  .slot-item-progress::-webkit-progress-value {background:var(--accent,#6846c8);border-radius:6px}
  .slot-item-action { color:var(--accent,#6846c8); font-weight:700; font-size:12px; }
  .slot-panel-heading { min-width: 0; flex: 1; }
  .slot-panel-heading h2 { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .slot-panel-header { gap: 12px; }
  .slot-panel-sheet:has(.scene-surface) {height:min(460px,85dvh)}
  .slot-panel-status { display: block; font-size: 12px; color: var(--text-muted, #94a3b8); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .slot-panel-status-success { color: var(--success, #4ade80); }
  .slot-panel-status-warning { color: var(--warning, #fbbf24); }
  .slot-panel-status-error { color: var(--error, #f87171); }
  .slot-panel-progress { display: flex; align-items: center; gap: 8px; font-size: 11px; color: var(--text-muted, #94a3b8); }
  .slot-panel-progress-track { height: 3px; width: 64px; background: var(--bg-tertiary, #334155); border-radius: 4px; overflow: hidden; }
  .slot-panel-progress-track > span { display: block; height: 100%; background: var(--accent, #5a9bc4); }
.panel-scene {margin:0 0 10px;display:flex;align-items:center;gap:8px}
 .panel-landscape {display:block;width:100%;height:auto;border-radius:16px}
 .panel-scene figcaption {flex:1 1 0;min-width:0;display:grid;gap:5px;overflow-wrap:anywhere}
 .panel-scene figcaption strong {font:600 19px/1.15 var(--font-display,system-ui)}
 .panel-scene figcaption span {font-size:13px;color:var(--text-muted,inherit)}
 .panel-scene figcaption + svg {width:min(34%,108px);flex:none}
 @media (prefers-reduced-motion:no-preference) {
 .panel-landscape[data-motion=true] .sky-drift {animation:sky-drift 8s ease-in-out infinite alternate}
 .panel-landscape[data-motion=true] .sky-fall {animation:sky-fall 1.45s linear infinite}
 .panel-landscape[data-motion=true] .sky-fly {animation:sky-fly 4s ease-in-out infinite alternate}
 }
 @keyframes sky-drift {to{transform:translateX(13px)}}
 @keyframes sky-fall {from{opacity:0;transform:translateY(-7px)}50%{opacity:1}to{opacity:0;transform:translate(-6px,12px)}}
 @keyframes sky-fly {50%{transform:translate(15px,8px)}to{transform:translate(31px,-10px)}}
  .slot-entry { display: flex; gap: 8px; margin-bottom: 10px; }
  .slot-panel-body { min-width: 0; overscroll-behavior: contain; }
  .slot-panel-document-content { min-height: 0; }
  .slot-panel-document-body { min-width: 0; }
  .slot-panel-grid-viewport { min-height: 0; container-type:size; }
  .slot-panel-grid {
    --cell-size: clamp(32px, min(
      calc((100cqw + 4px) / var(--slot-panel-grid-columns) - 4px),
      calc((100cqh + 4px) / var(--slot-panel-grid-rows) - 4px)
    ), 56px);
    flex:none;
    margin:auto;
  }
  .slot-panel-footer { display: flex; align-items: center; gap: 8px; flex-shrink: 0; padding: 10px 12px 11px; border-top: 1px solid var(--border, #334155); overflow-x: auto; }
  .slot-panel-cards-content { overflow: hidden; }
  .slot-panel-cards-result { flex-shrink: 0; max-height: 45%; overflow: auto; }

  .slot-drawing-viewer {
    box-sizing:border-box; width:96vw; height:92vh; margin:auto;
    color:var(--text-primary); background:var(--bg-secondary, white);
    padding:0; border:1px solid var(--border-strong); border-radius:20px;
  }
  .slot-drawing-viewer[open] { display:flex; flex-direction:column; }
  .slot-drawing-viewer header {display:flex;align-items:center;justify-content:space-between;padding:10px 14px}
  .slot-drawing-viewer h2 {overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .slot-drawing-viewer::backdrop {background:#30284680}
  .slot-panel-sheet::backdrop {
    background-color: rgba(0, 0, 0, 0.6);
    backdrop-filter: blur(4px);
    -webkit-backdrop-filter: blur(4px);
    animation: slotPanelBackdropFadeIn ${ANIMATION_DURATION}ms ease-out forwards;
  }

  .slot-panel-sheet.exiting::backdrop {
    animation: slotPanelBackdropFadeOut ${ANIMATION_DURATION}ms ease-out forwards;
  }

  .slot-panel-sheet {
    position: fixed;
    top: auto;
    margin: 0;
    padding: 0;
    width: 100%;
    max-width: none;
    box-sizing: border-box;
    color: inherit;
    bottom: 0;
    left: 0;
    right: 0;
    max-height: 70vh;
    background-color: var(--bg-secondary, #1e293b);
    border-top-left-radius: var(--radius-xl, 24px);
    border-top-right-radius: var(--radius-xl, 24px);
    border: 1px solid var(--border, rgba(148, 163, 184, 0.2));
    border-bottom: none;
    z-index: 101;
    display: flex;
    flex-direction: column;
    box-shadow: 0 -4px 30px rgba(0, 0, 0, 0.3);
    animation: slotPanelSlideUp ${ANIMATION_DURATION}ms cubic-bezier(0.32, 0.72, 0, 1) forwards;
  }

  .slot-panel-sheet.exiting {
    animation: slotPanelSlideDown ${ANIMATION_DURATION}ms cubic-bezier(0.32, 0.72, 0, 1) forwards;
  }

  .slot-panel-sheet-grid {
    height: min(70vh, 500px);
  }

  .slot-panel-sheet-cards {
    height: min(70vh, 560px);
  }

  .slot-panel-flip-scene {
    perspective: 1200px;
  }

  .slot-panel-flip-card {
    position: relative;
    width: 100%;
    height: 100%;
    transform-style: preserve-3d;
    transition: transform 400ms cubic-bezier(0.32, 0.72, 0, 1);
  }

  .slot-panel-flip-scene.flipped .slot-panel-flip-card {
    transform: rotateY(180deg);
  }

  .slot-panel-flip-face {
    position: absolute;
    inset: 0;
    display: flex;
    align-items: safe center;
    justify-content: safe center;
    backface-visibility: hidden;
    -webkit-backface-visibility: hidden;
    border-radius: var(--radius-lg, 16px);
    border: 1px solid var(--border, rgba(148, 163, 184, 0.2));
    background: var(--bg-glass, rgba(30, 41, 59, 0.9));
    padding: 12px;
    overflow: auto;
  }

  .slot-panel-flip-back {
    transform: rotateY(180deg);
  }

  .slot-panel-cards-result-success {
    border-color: var(--success, #4ade80);
    background: var(--success-dim, rgba(74, 222, 128, 0.12));
  }

  .slot-panel-cards-result-error {
    border-color: var(--error, #f87171);
    background: var(--error-dim, rgba(248, 113, 113, 0.12));
  }

  .slot-panel-cards-result-default {
    border-color: var(--border, rgba(148, 163, 184, 0.35));
    background: var(--bg-glass, rgba(30, 41, 59, 0.8));
  }

  .slot-panel-item {
    animation: slotPanelItemFadeIn 200ms ease-out backwards;
  }

  /* Controls. Hosts theme these through tokens; states stay in this sheet so
     an inline style never hides hover, focus, busy or disabled feedback. */
  .slot-panel-icon-button {
    display: flex;
    flex-shrink: 0;
    align-items: center;
    justify-content: center;
    width: 36px;
    height: 36px;
    padding: 0;
    border: 0;
    border-radius: var(--radius-md, 10px);
    background: transparent;
    color: var(--text-muted, #94a3b8);
    cursor: pointer;
    transition: color 150ms ease, background 150ms ease;
  }
  .slot-panel-icon-button:hover {
    background: var(--accent-dim, #8361ed20);
    color: var(--text-primary, #f1f5f9);
  }
  .slot-panel-resize { margin-right: -9px; }

  .slot-panel-action {
    box-sizing: border-box;
    flex: 0 0 auto;
    min-height: 34px;
    padding: 6px 13px;
    border: 1px solid var(--border, rgba(148, 163, 184, 0.2));
    border-radius: var(--radius-md, 10px);
    background: var(--bg-glass, rgba(30, 41, 59, 0.8));
    color: var(--text-primary, #f1f5f9);
    font: inherit;
    font-size: 13px;
    font-weight: 750;
    line-height: 1.4;
    white-space: nowrap;
    cursor: pointer;
    transition:
      background 150ms ease,
      border-color 150ms ease,
      box-shadow 150ms ease,
      translate 150ms ease;
  }
  .slot-panel-action:hover:not(${UNAVAILABLE}) {
    background: var(--bg-glass-light, rgba(51, 65, 85, 0.6));
    border-color: var(--border-strong, rgba(148, 173, 202, 0.4));
  }
  .slot-panel-action:active:not(${UNAVAILABLE}) { translate: 0 1px; }
  .slot-panel-action${UNAVAILABLE} { opacity: 0.5; cursor: not-allowed; }
  /* Most actions finish before this starts, so quick ones do not flicker. */
  :is(.inline-slot-panel, .slot-panel-sheet) button[aria-busy="true"] {
    cursor: progress;
    animation: slotPanelBusy 150ms 200ms ease both;
  }
  .slot-panel-action[data-variant="primary"] {
    border-color: transparent;
    border-radius: var(--radius-full, 999px);
    background: var(--accent, #5a9bc4);
    color: var(--on-accent, #0f172a);
    font-weight: 800;
    box-shadow: 0 3px 0 var(--accent-strong, #3c7398);
  }
  .slot-panel-action[data-variant="primary"]:hover:not(${UNAVAILABLE}) {
    background: var(--accent-hover, #6fabd1);
  }
  .slot-panel-action[data-variant="primary"]:active:not(${UNAVAILABLE}) {
    translate: 0 2px;
    box-shadow: 0 1px 0 var(--accent-strong, #3c7398);
  }
  .slot-panel-action[data-variant="primary"]${UNAVAILABLE} {
    background: var(--disabled-bg, #334155);
    color: var(--disabled-text, #94a3b8);
    box-shadow: none;
    opacity: 1;
  }
  .slot-panel-action[data-variant="danger"] {
    border-color: color-mix(in srgb, var(--error, #f87171) 30%, transparent);
    background: var(--error-dim, rgba(248, 113, 113, 0.2));
    color: var(--error, #f87171);
  }
  .slot-panel-action[data-variant="danger"]:hover:not(${UNAVAILABLE}) {
    border-color: var(--error, #f87171);
  }

  .slot-panel-section-action {
    padding: 4px 8px;
    border: 0;
    border-radius: var(--radius-sm, 6px);
    background: transparent;
    color: var(--accent, #5a9bc4);
    font: inherit;
    font-size: 12px;
    font-weight: 700;
    cursor: pointer;
    transition: background 150ms ease;
  }
  .slot-panel-section-action:hover:not(${UNAVAILABLE}) { background: var(--accent-dim, #8361ed20); }
  .slot-panel-section-action[data-variant="danger"] { color: var(--error, #f87171); }
  .slot-panel-section-action[data-variant="danger"]:hover:not(${UNAVAILABLE}) { background: var(--error-dim, rgba(248, 113, 113, 0.2)); }
  .slot-panel-section-action${UNAVAILABLE} { opacity: 0.5; cursor: not-allowed; }

  .slot-panel-input {
    box-sizing: border-box;
    flex: 1;
    min-width: 0;
    min-height: 38px;
    padding: 7px 12px;
    border: 1px solid var(--border, rgba(148, 163, 184, 0.2));
    border-radius: var(--radius-md, 10px);
    background: var(--field-bg, rgba(30, 41, 59, 0.8));
    color: var(--text-primary, #f1f5f9);
    font: inherit;
    font-size: 14px;
    transition: border-color 150ms ease, box-shadow 150ms ease;
  }
  .slot-panel-input::placeholder { color: var(--text-dim, #94a3b8); }
  .slot-panel-input:enabled:hover { border-color: var(--border-strong, rgba(148, 173, 202, 0.4)); }
  .slot-panel-input:enabled:focus {
    outline: none;
    border-color: var(--accent, #5a9bc4);
    box-shadow: 0 0 0 3px var(--accent-dim, #5a9bc440);
  }
  .slot-panel-input + .slot-panel-action { align-self: center; }

  .slot-panel-disclosure {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 0;
    border: 0;
    background: transparent;
    color: inherit;
    font: inherit;
    cursor: pointer;
  }
  .slot-panel-disclosure svg { transition: rotate 150ms ease; }
  .slot-panel-disclosure[aria-expanded="true"] svg { rotate: 90deg; }

  .slot-panel-item {
    display: flex;
    align-items: flex-start;
    gap: 12px;
    padding: 12px;
    border: 1px solid var(--border, rgba(148, 163, 184, 0.2));
    border-radius: var(--radius-md, 10px);
    background: var(--bg-glass, rgba(30, 41, 59, 0.8));
    transition: border-color 150ms ease, box-shadow 150ms ease, background 150ms ease;
    /* A list can hold thousands of rows. Only lay out and paint the ones in view. */
    content-visibility: auto;
    contain-intrinsic-size: auto 48px;
  }
  .slot-panel-item:has(> .slot-panel-item-clickable:hover:not(:disabled)) {
    border-color: var(--border-strong, rgba(148, 173, 202, 0.4));
    background: var(--field-bg, rgba(51, 65, 85, 0.6));
  }
  .slot-panel-item-content {
    flex: 1;
    min-width: 0;
    margin: -2px -4px;
    padding: 2px 4px;
    border: 0;
    border-radius: var(--radius-sm, 6px);
    background: transparent;
    color: inherit;
    font: inherit;
    text-align: left;
  }
  .slot-panel-item-clickable { cursor: pointer; }
  .slot-panel-item-clickable:hover .slot-item-action { text-decoration: underline; text-underline-offset: 2px; }

  .slot-panel-checkbox {
    display: flex;
    box-sizing: border-box;
    flex-shrink: 0;
    align-items: center;
    justify-content: center;
    width: ${CHECKBOX_SIZE};
    height: ${CHECKBOX_SIZE};
    margin: 0;
    padding: 0;
    border: 1.5px solid var(--border-strong, rgba(148, 173, 202, 0.5));
    border-radius: 7px;
    background: var(--field-bg, transparent);
    cursor: pointer;
    transition: border-color 150ms ease, background 150ms ease;
  }
  .slot-panel-checkbox:hover:not(:disabled) {
    border-color: var(--accent, #5a9bc4);
    background: var(--accent-dim, #5a9bc433);
  }
  .slot-panel-checkbox[data-checked="true"] {
    border-color: var(--success, #4ade80);
    background: var(--success, #4ade80);
    color: var(--bg-primary, #0f172a);
  }
  .slot-panel-checkbox[data-checked="true"]:hover:not(:disabled) {
    border-color: var(--success, #4ade80);
    background: color-mix(in srgb, var(--success, #4ade80) 82%, black);
  }
  .slot-panel-checkbox:disabled { cursor: default; }

  .slot-panel-grid-cell {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    min-width: 32px;
    min-height: 32px;
    aspect-ratio: 1 / 1;
    padding: 4px;
    border: 1px solid var(--border-strong, rgba(148, 173, 202, 0.4));
    border-radius: var(--radius-md, 10px);
    background: var(--bg-glass, rgba(30, 41, 59, 0.8));
    color: var(--text-primary, #f1f5f9);
    cursor: pointer;
    transition: border-color 150ms ease, box-shadow 150ms ease, background 150ms ease;
  }
  .slot-panel-grid-cell${UNAVAILABLE} { cursor: default; opacity: 1; }
  .slot-panel-grid-cell:hover:not(${UNAVAILABLE}) {
    border-color: var(--accent, #5a9bc4);
    background: var(--accent-dim, rgba(51, 65, 85, 0.6));
  }
  .slot-panel-grid-cell:focus-visible {
    outline: 2px solid var(--accent, #5a9bc4);
    outline-offset: -2px;
  }

  :is(.slot-panel-item, .slot-panel-grid-cell)[data-status="active"] {
    border-color: var(--accent, #5a9bc4);
    box-shadow: 0 0 0 1px var(--accent-glow, rgba(90, 155, 196, 0.3)), 0 0 12px var(--accent-glow, rgba(90, 155, 196, 0.3));
  }
  :is(.slot-panel-item, .slot-panel-grid-cell)[data-status="success"] {
    border-color: var(--success, #4ade80);
    background: var(--success-dim, rgba(74, 222, 128, 0.2));
  }
  :is(.slot-panel-item, .slot-panel-grid-cell)[data-status="warning"] {
    border-color: var(--warning, #fbbf24);
    background: var(--warning-dim, rgba(251, 191, 36, 0.1));
  }
  :is(.slot-panel-item, .slot-panel-grid-cell)[data-status="error"] {
    border-color: var(--error, #f87171);
    background: var(--error-dim, rgba(248, 113, 113, 0.2));
  }

  .slot-panel-empty {
    display: grid;
    justify-items: center;
    align-content: center;
    gap: 12px;
    padding: 16px;
    text-align: center;
  }
  /* Alone in a card, the message sits in the middle of the free space. */
  .slot-panel-empty:only-child { min-height: 100%; }
  .slot-panel-empty p {
    max-width: 32ch;
    margin: 0;
    color: var(--text-muted, #94a3b8);
    font-size: 14px;
    font-weight: 600;
    line-height: 1.45;
    text-wrap: balance;
  }
  .slot-panel-empty-icon {
    display: grid;
    place-items: center;
    width: 52px;
    height: 52px;
    border-radius: 17px;
    background: var(--accent-dim, rgba(90, 155, 196, 0.2));
    color: var(--accent, #5a9bc4);
  }
  .slot-panel-error {
    margin: 0;
    color: var(--error, #f87171);
    font-size: 12px;
    font-weight: 600;
    line-height: 1.4;
    overflow-wrap: anywhere;
  }
  .slot-panel-footer .slot-panel-error { min-width: 140px; }
  .slot-panel-form { display: grid; align-content: start; gap: 14px; }
  .slot-panel-form-message {
    margin: 0;
    color: var(--text-primary, #f1f5f9);
    font-size: 14px;
    line-height: 1.45;
    overflow-wrap: anywhere;
  }
  .slot-panel-field { display: grid; gap: 5px; min-width: 0; }
  .slot-panel-field-label { color: var(--text-primary, #f1f5f9); font-size: 13px; font-weight: 700; }
  .slot-panel-field-optional { color: var(--text-muted, #94a3b8); font-weight: 500; }
  .slot-panel-field-description { margin: 0; color: var(--text-muted, #94a3b8); font-size: 12px; line-height: 1.4; }
  .slot-panel-field .slot-panel-input { width: 100%; }
  .slot-panel-field select.slot-panel-input {
    appearance: none;
    padding-right: 32px;
    background-image:
      linear-gradient(45deg, transparent 50%, currentColor 50%),
      linear-gradient(135deg, currentColor 50%, transparent 50%);
    background-position: calc(100% - 18px) 50%, calc(100% - 13px) 50%;
    background-size: 5px 5px;
    background-repeat: no-repeat;
  }
  .slot-panel-field textarea.slot-panel-input { min-height: 72px; resize: vertical; }
  .slot-panel-field .slot-panel-input[aria-invalid="true"] { border-color: var(--error, #f87171); }
  .slot-panel-field-check { display: flex; align-items: flex-start; gap: 9px; cursor: pointer; }
  .slot-panel-field-check input { width: 18px; height: 18px; margin: 0; accent-color: var(--accent, #5a9bc4); }
  .slot-panel-field-check input:focus-visible { outline: 2px solid var(--accent, #5a9bc4); outline-offset: 2px; }

  /* In a conversation, text panels grow with their content. Panels that draw to
     fit their box need a definite height. */
  .embedded-slot-panel {
    height: auto;
    max-height: 420px;
    overflow: hidden;
    border: 1px solid var(--border-strong, rgba(148, 163, 184, 0.3));
    border-radius: 18px;
    background: var(--bg-secondary, #1e293b);
    --slot-panel-header-padding: 10px 14px;
  }
  .embedded-slot-panel .slot-panel-header { min-height: 0 !important; }
  .embedded-slot-panel:is([data-panel="grid"], [data-panel="cards"], [data-panel="canvas"], [data-panel="scene"]) { height: 340px; }

  .slot-panel-grid-content > .slot-panel-error { padding: 4px 0; text-align: center; }

  .slot-panel-grid-result {
    animation: slotPanelResultEnter 250ms ease-out both;
  }

  .slot-panel-grid-result-symbol-success {
    color: var(--success, #4ade80);
    border-color: var(--success, #4ade80);
    background: var(--success-dim, rgba(74, 222, 128, 0.12));
  }

  .slot-panel-grid-result-symbol-error {
    color: var(--error, #f87171);
    border-color: var(--error, #f87171);
    background: var(--error-dim, rgba(248, 113, 113, 0.12));
  }

  .slot-panel-grid-result-symbol-default {
    color: var(--text-muted, #94a3b8);
    border-color: var(--border, rgba(148, 163, 184, 0.35));
    background: var(--bg-glass, rgba(30, 41, 59, 0.8));
  }

  @media (prefers-reduced-motion: reduce) {
    .slot-panel-grid-result {
      animation: none;
    }

    .slot-panel-flip-card {
      transition: none;
    }
  }
`;

// =============================================================================
// Inline Styles
// =============================================================================

const styles: Record<string, CSSProperties> = {
  handleWrapper: {
    display: "flex",
    justifyContent: "center",
    padding: "12px 0 4px",
  },
  handle: {
    width: "36px",
    height: "4px",
    backgroundColor: "var(--bg-tertiary, #334155)",
    borderRadius: "2px",
  },
  header: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    boxSizing: "border-box",
    minHeight: "64px",
    padding: "var(--slot-panel-header-padding, 8px 20px 16px)",
    borderBottom: "1px solid var(--border, rgba(148, 163, 184, 0.2))",
    flexShrink: 0,
  },
  title: {
    fontSize: "var(--slot-panel-title-size, 18px)",
    fontWeight: "600",
    color: "var(--text-primary, #f1f5f9)",
    margin: 0,
  },
  content: {
    minHeight: 0,
    flex: 1,
    overflow: "auto",
    padding: "var(--slot-panel-content-padding, 16px 20px 24px)",
  },
  documentBody: {
    margin: 0,
    fontSize: "14px",
    lineHeight: 1.55,
    color: "var(--text-primary, #f1f5f9)",
    whiteSpace: "pre-wrap",
    wordBreak: "break-word",
  },
  gridContent: {
    flex: "1 1 0",
    minHeight: 0,
    display: "flex",
    flexDirection: "column",
    overflow: "hidden",
    padding: "4px 8px",
  },
  gridViewport: {
    flex: "1 1 0",
    minHeight: 0,
    width: "100%",
    display: "flex",
    alignItems: "safe center",
    justifyContent: "safe center",
    overflow: "auto",
  },
  gridResult: {
    width: "100%",
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    justifyContent: "center",
    textAlign: "center",
    padding: "var(--slot-panel-result-padding, 24px 20px)",
  },
  gridResultSymbol: {
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    width: "var(--slot-panel-result-symbol-size, 72px)",
    height: "var(--slot-panel-result-symbol-size, 72px)",
    border: "2px solid",
    borderRadius: "50%",
    fontSize: "var(--slot-panel-result-icon-size, 42px)",
    fontWeight: "500",
    lineHeight: 1,
    marginBottom: "var(--slot-panel-result-gap, 18px)",
  },
  gridResultTitle: {
    margin: 0,
    color: "var(--text-primary, #f1f5f9)",
    fontSize: "var(--slot-panel-result-title-size, 26px)",
    fontWeight: "650",
    lineHeight: 1.2,
  },
  gridResultMessage: {
    maxWidth: "280px",
    margin: "8px 0 0",
    color: "var(--text-muted, #94a3b8)",
    fontSize: "14px",
    lineHeight: 1.5,
  },
  section: {
    marginBottom: "12px",
  },
  sectionHeader: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "8px",
    marginBottom: "8px",
  },
  sectionTitle: {
    fontSize: "13px",
    fontWeight: "750",
    color: "var(--text-muted, #94a3b8)",
    margin: 0,
    display: "flex",
    alignItems: "center",
  },
  sectionActions: {
    display: "flex",
    gap: "8px",
  },
  itemList: {
    listStyle: "none",
    margin: 0,
    padding: 0,
    display: "flex",
    flexDirection: "column",
    gap: "8px",
  },
  grid: {
    display: "grid",
    gap: "4px",
  },
  gridCellLabel: {
    fontSize: "22px",
    fontWeight: "600",
    lineHeight: 1.2,
  },
  gridCellSublabel: {
    fontSize: "11px",
    color: "var(--text-muted, #94a3b8)",
    marginTop: "4px",
  },
  itemMedia: {
    width: "48px",
    height: "48px",
    borderRadius: "var(--radius-sm, 6px)",
    objectFit: "cover",
    flexShrink: 0,
  },
  itemLabel: {
    display: "block",
    fontSize: "14px",
    fontWeight: "500",
    color: "var(--text-primary, #f1f5f9)",
    wordBreak: "break-word",
  },
  itemLabelChecked: {
    textDecoration: "line-through",
    color: "var(--text-dim, #64748b)",
  },
  itemSublabel: {
    display: "block",
    fontSize: "12px",
    color: "var(--text-muted, #94a3b8)",
    marginTop: "4px",
  },

  cardsContent: {
    flex: 1,
    minHeight: 0,
    display: "flex",
    flexDirection: "column",
    gap: "16px",
    overflow: "auto",
    padding: "var(--slot-panel-content-padding, 16px 20px 24px)",
  },

  flipScene: {
    flex: 1,
    width: "100%",
    minHeight: 0,
  },
  flipCard: {
    height: "100%",
    width: "100%",
    minHeight: 0,
  },
  flipFace: {
    minHeight: 0,
  },
  cardFaceText: {
    margin: 0,
    fontSize: "18px",
    fontWeight: "600",
    lineHeight: 1.35,
    textAlign: "center",
    color: "var(--text-primary, #f1f5f9)",
    wordBreak: "break-word",
  },
  /** The question, kept above the answer so people can rate themselves. */
  cardQuestionText: {
    margin: "0 0 8px",
    fontSize: "14px",
    fontWeight: "500",
    lineHeight: 1.4,
    textAlign: "center",
    color: "var(--text-muted, #94a3b8)",
    wordBreak: "break-word",
  },
  answerForm: {
    flex: 1,
    minWidth: 0,
    display: "flex",
    gap: "8px",
    alignItems: "center",
  },
  cardsResult: {
    display: "flex",
    flexDirection: "column",
    gap: "4px",
    padding: "8px 10px",
    borderRadius: "var(--radius-md, 10px)",
    borderWidth: "1px",
    borderStyle: "solid",
  },
  cardsResultTitle: {
    fontSize: "14px",
    color: "var(--text-primary, #f1f5f9)",
  },
  cardsResultMessage: {
    fontSize: "12px",
    color: "var(--text-muted, #94a3b8)",
  },
};
