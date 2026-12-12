import { Select as BaseSelect } from "@base-ui/react/select";
import { CaretDownIcon } from "@phosphor-icons/react/dist/csr/CaretDown";
import { CheckIcon } from "@phosphor-icons/react/dist/csr/Check";
import { useRef, type ComponentProps } from "react";

interface SelectOption<Value extends string> {
  value: Value;
  label: string;
  disabled?: boolean;
}

interface SelectProps<Value extends string> extends Pick<
  ComponentProps<"button">,
  | "id"
  | "ref"
  | "name"
  | "disabled"
  | "aria-label"
  | "aria-describedby"
  | "aria-required"
  | "aria-invalid"
> {
  options: readonly SelectOption<Value>[];
  value: Value;
  onValueChange: (value: Value) => void;
}

export function Select<Value extends string>({
  name,
  disabled,
  options,
  value,
  onValueChange,
  ...trigger
}: SelectProps<Value>) {
  // Content outside a modal dialog is inert. Keep its popup in the same
  // top layer, outside the scrolling form.
  const container = useRef<HTMLElement>(null);

  return (
    <BaseSelect.Root<Value>
      name={name}
      disabled={disabled || options.length === 0}
      items={options}
      value={value}
      onValueChange={(next) => {
        if (next !== null) onValueChange(next);
      }}
      modal={false}
    >
      <BaseSelect.Trigger {...trigger} className="ui-select">
        <BaseSelect.Value
          className="ui-select-value"
          ref={(node) => {
            if (node)
              container.current =
                node.closest("dialog") ?? node.ownerDocument.body;
          }}
        />
        <BaseSelect.Icon className="ui-select-caret">
          <CaretDownIcon size={15} weight="bold" />
        </BaseSelect.Icon>
      </BaseSelect.Trigger>
      <BaseSelect.Portal container={container}>
        <BaseSelect.Positioner
          className="ui-select-positioner"
          positionMethod="fixed"
          align="start"
          alignItemWithTrigger={false}
          sideOffset={5}
          collisionPadding={8}
        >
          <BaseSelect.Popup className="ui-select-popup">
            <BaseSelect.List className="ui-select-list">
              {options.map((option) => (
                <BaseSelect.Item
                  key={option.value}
                  className="ui-select-option"
                  value={option.value}
                  label={option.label}
                  disabled={option.disabled}
                >
                  <BaseSelect.ItemText>{option.label}</BaseSelect.ItemText>
                  <BaseSelect.ItemIndicator className="ui-select-check">
                    <CheckIcon size={16} weight="bold" />
                  </BaseSelect.ItemIndicator>
                </BaseSelect.Item>
              ))}
            </BaseSelect.List>
          </BaseSelect.Popup>
        </BaseSelect.Positioner>
      </BaseSelect.Portal>
    </BaseSelect.Root>
  );
}
