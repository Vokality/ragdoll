import { createElement } from "react";
import {
  getSlotIcon,
  type ExtensionUISlot,
} from "@vokality/ragdoll-extensions/ui";
import { Button } from "./ui/button";
import { Icon } from "./ui/icons";

interface SuggestionChipsProps {
  empty?: boolean;
  disabled?: boolean;
  onPick: (prompt: string) => void;
  slots: readonly ExtensionUISlot[];
}

/** Suggestions fill the composer. The user decides when to send. */
export function SuggestionChips({
  onPick,
  slots,
  empty = false,
  disabled = false,
}: SuggestionChipsProps) {
  const suggestions = slots
    .flatMap((slot) =>
      slot.suggestion
        ? [
            {
              ...slot.suggestion,
              key: slot.id,
              icon: slot.icon,
            },
          ]
        : [],
    )
    .slice(0, 2);
  return (
    <div className="suggestion-chips animate-fadeIn" data-empty={empty}>
      <p>What would help today?</p>
      <div className="suggestion-options">
        {suggestions.map((suggestion, index) => (
          <Button
            variant="plain"
            key={suggestion.key}
            type="button"
            disabled={disabled}
            className="chip"
            data-icon={suggestion.icon}
            style={{ animationDelay: `${index * 70}ms` }}
            onClick={() => onPick(suggestion.prompt)}
          >
            {createElement(getSlotIcon(suggestion.icon), { size: 18 })}
            {suggestion.label}
          </Button>
        ))}
        <Button
          variant="plain"
          disabled={disabled}
          className="chip"
          data-icon="think"
          onClick={() =>
            onPick(
              "I'd like to think something through with you. Ask me what's on my mind.",
            )
          }
        >
          <Icon name="think" size={18} />
          Think it through
        </Button>
      </div>
    </div>
  );
}
