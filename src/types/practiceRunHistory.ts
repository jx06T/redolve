import type { LearningAnswer } from './learning';

export type OfficialAnswer = {
  answer: LearningAnswer;
  durationMs: number;
  revisits: number;
  answerChanges: number;
  usedOriginalImage: boolean;
  answeredAt: string | null;
  finalSnapshotId?: string;
  finalInkDigest?: string | null;
};

export type RunHistoryState = {
  deadlineAt: string | null;
  lockedAt: string | null;
  revealedAt: string | null;
};

export type RunEvent = {
  eventId: string;
  deviceSession: string;
  sequence: number;
  entryId: string;
  kind: 'enter' | 'leave' | 'firstStroke' | 'answer' | 'background' | 'foreground';
  occurredAt: string;
  progress: OfficialAnswer;
  verified?: boolean;
};

export type SnapshotReason = 'time' | 'leave' | 'clear' | 'erase' | 'submit' | 'timeout';
export type RunSnapshot = {
  snapshotId: string;
  digest: string | null;
  activeMs: number;
  capturedAt: string;
  reason: SnapshotReason;
  verified: number;
};

export type RunReview = { reflection: string | null; version: number; updatedAt?: string };
