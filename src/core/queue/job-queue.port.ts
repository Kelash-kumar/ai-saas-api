export const JOB_QUEUE = Symbol('JOB_QUEUE');

/** Transport carries only a durable job ID. Workers reload scope/input from the database. */
export interface JobQueue {
  enqueue(jobId: string): Promise<void>;
}
