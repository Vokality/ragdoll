import { useRef } from "react";
import { IconButton, type IconButtonProps } from "./button";

export interface FilePickerButtonProps extends Omit<
  IconButtonProps,
  "onClick"
> {
  onPick: (files: File[]) => void;
}

/** An icon button that opens the system's file picker. */
export function FilePickerButton({ onPick, ...props }: FilePickerButtonProps) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        ref={input}
        type="file"
        multiple
        hidden
        aria-label={props["aria-label"]}
        onChange={({ currentTarget }) => {
          onPick([...(currentTarget.files ?? [])]);
          // Choosing the same file again must still count as a change.
          currentTarget.value = "";
        }}
      />
      <IconButton {...props} onClick={() => input.current?.click()} />
    </>
  );
}
