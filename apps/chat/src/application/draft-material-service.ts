import type { ElectronAPI } from "../../shared/ipc";
import type {
  Attachment,
  AttachmentUpload,
  ReferenceSuggestion,
} from "../../shared/message-materials";

type DraftMaterialGateway = Pick<
  ElectronAPI,
  | "addAttachment"
  | "discardAttachment"
  | "getAttachmentPreview"
  | "searchReferences"
>;

/** Files and extension items for the message the user is writing. */
export class DraftMaterialService {
  private readonly gateway: DraftMaterialGateway;
  private readonly prepare: (file: File) => Promise<AttachmentUpload>;
  private readonly reportError: (error: unknown) => void;

  constructor(
    gateway: DraftMaterialGateway,
    prepare: (file: File) => Promise<AttachmentUpload>,
    reportError: (error: unknown) => void,
  ) {
    this.gateway = gateway;
    this.prepare = prepare;
    this.reportError = reportError;
  }

  /** Rejects with a message for the user when the file cannot be used. */
  readonly attach = async (file: File): Promise<Attachment> =>
    this.gateway.addAttachment(await this.prepare(file));

  readonly discard = (id: string): void => {
    void this.gateway.discardAttachment(id).catch(this.reportError);
  };

  readonly preview = (id: string): Promise<string | null> =>
    this.gateway.getAttachmentPreview(id);

  readonly search = (query: string): Promise<ReferenceSuggestion[]> =>
    this.gateway.searchReferences(query);
}
