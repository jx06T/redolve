import type { PracticeScope } from './practice';
import type { LearningData, PersonalQuestionRef } from './learning';
export interface AnalysisUnitPractice {
  attemptedQuestions: number; latestCorrect: number;
  repeatedQuestions: number; changedToCorrect: number; changedToIncorrect: number;
}
export type AnalysisUnitResultChange = 'incorrect_to_correct' | 'correct_to_incorrect' | 'unchanged';
export interface AnalysisMetric {
  id: string; label: string; questions: number; attempts: number; correct: number; automatic: number; self: number; viewedImage: number;
  practice?: AnalysisUnitPractice;
  previous?: { attempts: number; correct: number; attemptedQuestions?: number };
  sameQuestions?: { count: number; changedToCorrect: number; changedToIncorrect: number };
}
export interface AnalysisStats {
  scope: PracticeScope; days: number; from: string; cutoff: string; questions: number; prepared: number; confirmed: number;
  attempts: number; correct: number; automatic: number; self: number; viewedImage: number;
  changedToCorrect: number; changedToIncorrect: number; repeatedQuestions: number; units: AnalysisMetric[];
  timezone?: string; aiRecognized?: number; missingCorrectAnswer?: number; missingOriginalAnswer?: number; withoutRevision?: number;
  sources?: { owned: number; saved: number };
  daily?: { date: string; attempts: number; correct: number; automatic: number; self: number }[];
  comparison?: { from: string; cutoff: string; attempts: number; correct: number; automatic: number; self: number; viewedImage: number;
    matchedQuestions: number; previousMatchedAttempts: number; previousMatchedCorrect: number; currentMatchedAttempts: number; currentMatchedCorrect: number };
  cycle?: { kind: 'baseline' | 'cycle'; baselineReportId: string | null; from: string; cutoff: string; changes: AnalysisChanges };
}
export interface AnalysisChanges { newQuestions: number; updatedQuestions: number; newAttempts: number; correctedAttempts: number; reviewedAttempts?: number }
export interface AnalysisEligibility {
  canGenerate: boolean; reason: 'first' | 'ready' | 'cooldown' | 'no_changes' | 'no_questions' | 'in_progress' | 'retry';
  availableAt: string | null; latestReportId: string | null; activeReportId: string | null; baselineCutoff: string | null; changes: AnalysisChanges;
}
export interface PreviousAnalysisContext { id: string | null; cutoff: string; stats: AnalysisStats | null; interpretation: AnalysisInterpretation | null; detailsAvailable: boolean }
export type AnalysisErrorReason = LearningData['personal']['errorReasons'][number];
export interface AnalysisErrorTag { code: string; label: string; reasonIndex: number }
export interface AnalysisEvidence { id: string; ref: PersonalQuestionRef; revisionId: string; topicId: string; text: string; originalAnswer: unknown; correctAnswer: unknown; errorReasons: unknown; attempts: number; correct: number;
  confirmationStatus?: 'ai' | 'confirmed';
  unitResultChange?: AnalysisUnitResultChange;
  tags?: string[];
  errorTags?: AnalysisErrorTag[];
  confirmedWeaknessIds?: string[];
  weaknessReviews?: import('./weakness').WeaknessAttemptEvidence[];
  options?: { id: string; label: string; text: string }[];
  correctionSummary?: string;
  recentAttempts?: { id: string; revisionId: string; answer: unknown; correctAnswer: unknown; answerDisplay?: string; correctAnswerDisplay?: string;
    result: string; gradingMethod: string; answeredAt: string; usedOriginalImage: boolean }[];
}
export interface AnalysisFinding {
  kind?: 'unit_performance' | 'error_pattern' | 'other';
  title: string; explanation: string; evidenceIds: string[]; metricIds: string[]; practiceQuestionIds?: string[];
  weaknessIds?: string[]; suggestedAction?: string;
}
export interface AnalysisInterpretation { overview?: string; findings: AnalysisFinding[] }
export interface AnalysisReport { id: string; status: 'pending' | 'complete' | 'failed'; stats: AnalysisStats;
  interpretation: AnalysisInterpretation | null; evidence: AnalysisEvidence[]; createdAt: string; detailExpiresAt: string; expired: boolean; error: string | null;
  model?: string | null; catalogQuestions?: number; source?: {provider:string;model:string | null} }
export interface AnalysisSubjectSummary { id: string; label: string; questions: number; prepared: number; confirmed: number; attempts: number; correct: number;
  latestReport: { id: string; createdAt: string; status: string } | null }
export interface AnalysisReply { text: string; evidenceIds: string[] }
export interface AnalysisFollowup { id: string; question: string; status: 'pending' | 'complete' | 'failed'; answer: AnalysisReply | null;
  evidence: AnalysisEvidence[]; createdAt: string; error: string | null }
