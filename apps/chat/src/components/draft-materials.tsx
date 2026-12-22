import {
  isImage,
  type Attachment,
  type ReferenceSuggestion,
} from "../../shared/message-materials";
import {
  AttachmentImage,
  MaterialChip,
  ReferenceIcon,
  type LoadPreview,
} from "./message-materials";
import { IconButton } from "./ui/button";
import { Icon } from "./ui/icons";

function RemoveButton({
  name,
  onRemove,
}: {
  name: string;
  onRemove: () => void;
}) {
  return (
    <IconButton
      variant="plain"
      className="material-remove"
      aria-label={`Remove ${name}`}
      title="Remove"
      onClick={onRemove}
    >
      <Icon name="close" size={12} />
    </IconButton>
  );
}

/** Files and extension items added to the message being written. */
export function DraftMaterialList({
  attachments,
  references,
  adding,
  loadPreview,
  onRemoveAttachment,
  onRemoveReference,
}: {
  attachments: Attachment[];
  references: ReferenceSuggestion[];
  adding: { id: number; name: string }[];
  loadPreview: LoadPreview;
  onRemoveAttachment: (id: string) => void;
  onRemoveReference: (item: ReferenceSuggestion) => void;
}) {
  if (!attachments.length && !references.length && !adding.length) return null;
  return (
    <ul className="draft-materials" aria-label="Added to your message">
      {attachments.map((attachment) => (
        <li key={attachment.id}>
          <MaterialChip
            icon={
              isImage(attachment) ? (
                <AttachmentImage
                  attachment={attachment}
                  loadPreview={loadPreview}
                />
              ) : (
                <Icon name="file" size={18} />
              )
            }
            action={
              <RemoveButton
                name={attachment.name}
                onRemove={() => onRemoveAttachment(attachment.id)}
              />
            }
          >
            {attachment.name}
          </MaterialChip>
        </li>
      ))}
      {adding.map(({ id, name }) => (
        <li key={`adding-${id}`} role="status">
          <span className="material-chip is-adding">
            <span className="spinner-sm" aria-hidden="true" />
            <span className="material-name">Adding {name}…</span>
          </span>
        </li>
      ))}
      {references.map((item) => (
        <li key={`${item.extensionId}:${item.providerId}:${item.itemId}`}>
          <MaterialChip
            icon={<ReferenceIcon icon={item.icon} />}
            action={
              <RemoveButton
                name={item.title}
                onRemove={() => onRemoveReference(item)}
              />
            }
          >
            <span className="sr-only">{item.label}: </span>
            {item.title}
          </MaterialChip>
        </li>
      ))}
    </ul>
  );
}
