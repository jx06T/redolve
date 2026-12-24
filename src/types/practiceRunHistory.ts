import type { LearningAnswer } from './learning';

export type RunPhase = 'official' | 'extension' | 'review';
export type RunConfidence = 'certain' | 'unsure' | 'guess';
export const confidenceLabels:Record<RunConfidence,string> = {certain:'有把握',unsure:'不確定',guess:'猜測'};
export type OfficialAnswer = {
  answer: LearningAnswer;
  durationMs: number;
  revisits: number;
  answerChanges: number;
  usedOriginalImage: boolean;
  answeredAt: string | null;
  confidence?: RunConfidence;
  finalSnapshotId?: string;
  finalInkDigest?: string | null;
};

export type RunHistoryState = {
  deadlineAt: string | null;
  lockedAt: string | null;
  revealedAt: string | null;
  extensionStartedAt?: string | null;
  extensionLockedAt?: string | null;
};

export type RunEvent = {
  eventId: string;
  deviceSession: string;
  sequence: number;
  entryId: string;
  kind: 'enter' | 'leave' | 'firstStroke' | 'answer' | 'background' | 'foreground' | 'confidence';
  occurredAt: string;
  progress: OfficialAnswer;
  verified?: boolean;
  phase?: 'extension';
};

export type SnapshotReason = 'time' | 'leave' | 'clear' | 'erase' | 'submit' | 'timeout' | 'manual';
export type RunSnapshot = {
  snapshotId: string;
  digest: string | null;
  activeMs: number;
  capturedAt: string;
  reason: SnapshotReason;
  verified: number;
  phase?: RunPhase;
};

export type RunReview = { reflection: string | null; cause?: string | null; version: number; updatedAt?: string };
export type ExtensionAnswer = {
  entryId: string;
  answer: LearningAnswer;
  durationMs: number;
  result: 'correct'|'incorrect'|'ungraded'|'blank';
  gradingMethod: 'automatic'|'self'|null;
};
export type RevealedRunDetails = {
  confidence: Record<string,RunConfidence>;
  extension: ExtensionAnswer[];
  extensionWallMs: number | null;
};
