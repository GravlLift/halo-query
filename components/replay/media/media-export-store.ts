export type MediaExportStage =
  | 'selecting'
  | 'trimming'
  | 'exporting'
  | 'finalizing'
  | 'complete'
  | 'failed'
  | 'cancelled';

export interface MediaExportJob {
  id: number;
  filename: string;
  stage: MediaExportStage;
  completed: number;
  total: number;
  error?: string;
  detail?: string;
  warnings?: string[];
}

export class MediaExportStore {
  private jobs: MediaExportJob[] = [];
  private listeners = new Set<() => void>();
  private nextId = 0;
  private expanded = true;

  getSnapshot = () => this.jobs;
  getExpandedSnapshot = () => this.expanded;

  setExpanded(expanded: boolean) {
    if (this.expanded === expanded) return;
    this.expanded = expanded;
    this.listeners.forEach((listener) => listener());
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  start(filename: string) {
    const id = this.nextId++;
    this.expanded = true;
    this.jobs = [
      { id, filename, stage: 'selecting', completed: 0, total: 0 },
      ...this.jobs,
    ];
    this.listeners.forEach((listener) => listener());
    return id;
  }

  update(id: number, patch: Partial<Omit<MediaExportJob, 'id'>>) {
    if (!this.jobs.some((job) => job.id === id)) return;
    this.jobs = this.jobs.map((job) =>
      job.id === id ? { ...job, ...patch } : job,
    );
    this.listeners.forEach((listener) => listener());
  }
}

export const mediaExportStore = new MediaExportStore();
