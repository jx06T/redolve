import { sharingApi } from './sharingApi';

export function requestPracticeSet<T>(suffix = '', method = 'GET', body?: unknown, signal?: AbortSignal, conditions?:Record<string,string>): Promise<T> {
  return sharingApi<T>('/study-sets/practice-sets' + suffix, method, body, signal,{
    headers:conditions,invalidateQuestions:suffix.endsWith('/attempts'),
  });
}
