/** Work Lumen will do later, ready to show. */
export interface ScheduledActionInfo {
  id: string;
  title: string;
  instructions: string;
  /** For example “Tomorrow at 9:00 AM · Daily”, or “Due today at 9:00 AM”. */
  when: string;
}
