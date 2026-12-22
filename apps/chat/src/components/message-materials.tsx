import { getSlotIcon } from "@vokality/ragdoll-extensions/ui";
import { createElement, useEffect, useState, type ReactNode } from "react";
import {
  isImage,
  type Attachment,
  type MessageReference,
} from "../../shared/message-materials";
import { Icon } from "./ui/icons";
import "./message-materials.css";

export type LoadPreview = (attachmentId: string) => Promise<string | null>;

/** Shows the image, or its name when the file cannot be loaded. */
export function AttachmentImage({
  attachment: { id, name },
  loadPreview,
}: {
  attachment: Attachment;
  loadPreview: LoadPreview;
}) {
  const [source, setSource] = useState<string | null>();
  useEffect(() => {
    let current = true;
    loadPreview(id).then(
      (value) => current && setSource(value),
      () => current && setSource(null),
    );
    return () => {
      current = false;
    };
  }, [id, loadPreview]);
  if (source === null)
    return (
      <MaterialChip icon={<Icon name="file" size={16} />}>
        {name} (image unavailable)
      </MaterialChip>
    );
  return source ? (
    <img src={source} alt={name} />
  ) : (
    <span
      className="attachment-loading"
      role="img"
      aria-label={`Loading ${name}`}
    />
  );
}

export function MaterialChip({
  icon,
  children,
  action,
}: {
  icon: ReactNode;
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <span className="material-chip">
      {icon}
      <span className="material-name">{children}</span>
      {action}
    </span>
  );
}

export function ReferenceIcon({ icon }: Pick<MessageReference, "icon">) {
  return createElement(getSlotIcon(icon), { size: 16 });
}

/** The files and extension items that came with a message. */
export function MessageMaterials({
  attachments = [],
  references = [],
  loadPreview,
}: {
  attachments?: Attachment[];
  references?: MessageReference[];
  loadPreview: LoadPreview;
}) {
  if (!attachments.length && !references.length) return null;
  return (
    <ul className="message-materials" aria-label="Added to this message">
      {attachments.map((attachment) => (
        <li key={attachment.id}>
          {isImage(attachment) ? (
            <AttachmentImage
              attachment={attachment}
              loadPreview={loadPreview}
            />
          ) : (
            <MaterialChip icon={<Icon name="file" size={16} />}>
              {attachment.name}
            </MaterialChip>
          )}
        </li>
      ))}
      {references.map(({ title, label, icon }) => (
        <li key={`${label}:${title}`}>
          <MaterialChip icon={<ReferenceIcon icon={icon} />}>
            <span className="sr-only">{label}: </span>
            {title}
          </MaterialChip>
        </li>
      ))}
    </ul>
  );
}
