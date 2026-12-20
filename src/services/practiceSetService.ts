import { sharingApi } from './sharingApi';

export function requestPracticeSet<T>(suffix = '', method = 'GET', body?: unknown, signal?: AbortSignal): Promise<T> {
  return sharingApi<T>('/study-sets/practice-sets' + suffix, method, body, signal);
}
