import { Button } from "./button";

interface SegmentedControlProps<Value extends string> {
  label: string;
  options: readonly Value[];
  value: Value;
  onValueChange: (value: Value) => void;
}

export function SegmentedControl<Value extends string>({
  label,
  options,
  value,
  onValueChange,
}: SegmentedControlProps<Value>) {
  return (
    <div className="ui-segments" role="group" aria-label={label}>
      {options.map((option) => (
        <Button
          key={option}
          variant="plain"
          aria-pressed={value === option}
          onClick={() => onValueChange(option)}
        >
          {option}
        </Button>
      ))}
    </div>
  );
}
