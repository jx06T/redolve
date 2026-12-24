import type { LearningAnswer, LearningContent } from './learning';
import type { RunHistoryState } from './practiceRunHistory';
export type TextQuestion = { id:string;subjectId:string;topicId:string|null;origin:'ai'|'external';content:LearningContent;tags:string[];explanation:string;source:string;model:string|null;createdAt:string };
export type SetSettings = {timeLimitMinutes:number|null;hideTags:boolean;hideAnswers:boolean;hideHints:boolean};
export type SetEntry = {id:string;questionId:string;revisionId:string|null;origin:'owned'|'saved'|'ai'|'external';content:LearningContent;weaknessIds:string[];tags:string[];explanation:string;imageUrl:string|null};
export type PracticeSet = {id:string;subjectId:string;title:string;settings:SetSettings;version:number;createdAt:string;updatedAt:string;questions:SetEntry[]};
export type PracticeSetSummary=Omit<PracticeSet,'questions'>&{questionCount:number;lastCompletedAt:string|null};
export type SetRun = {id:string;setId:string;startedAt:string;completedAt:string|null;history?:RunHistoryState;responses?:{id:string;entryId:string;answer:LearningAnswer;result:'correct'|'incorrect'|'skipped';gradingMethod:'automatic'|'self'|null;durationMs:number;revisits:number;answerChanges:number;answeredAt:string;weaknessIds:string[]}[];summary?:{correct:number;incorrect:number;skipped:number;durationMs:number}};
export type SetRunComparison = { previous: Pick<SetRun,'id'|'completedAt'|'summary'|'responses'> | null };
