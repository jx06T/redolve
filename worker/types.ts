// Worker Environment Bindings and Type Definitions

export interface Bindings {
  DB: D1Database;
  STORAGE: R2Bucket;
  KV: KVNamespace;
  GUEST_AI_LIMITER: RateLimit;
  UPLOAD_LIMITER: RateLimit;
  EXTERNAL_AI_TEST_LIMITER?: RateLimit;
  EXTERNAL_AI_TEST_ENABLED?: string;
  ASSETS?: Fetcher;
  GEMINI_API_KEY?: string;
  GEMINI_ANALYSIS_MODEL?: string;
  GEMINI_ANALYSIS_SELECTION_MODEL?: string;
  GEMINI_ANALYSIS_REPORT_MODEL?: string;
  GEMINI_ANALYSIS_FOLLOWUP_MODEL?: string;
  GEMINI_CORRECTION_MODEL?: string;
  GEMINI_PRACTICE_GENERATION_MODEL?: string;
  BETTER_AUTH_SECRET?: string;
  JWT_SECRET?: string;
  /** Comma-separated Google account emails with admin access. Replaces ADMIN_SECRET. */
  ADMIN_EMAILS?: string;
  /** Google OAuth 2.0 Client ID (better-auth Google provider) */
  GOOGLE_CLIENT_ID?: string;
  /** Google OAuth 2.0 Client Secret (better-auth Google provider) */
  GOOGLE_CLIENT_SECRET?: string;
  AI_PROVIDER?: string;
  /** Enable only after 0014 has been applied. */
  LEARNING_ENABLED?: string;
  /** Enable after 0015; recognition may remain manually retried. */
  PRACTICE_ENABLED?: string;
  ANALYSIS_ENABLED?: string;
  ALLOWED_ORIGINS?: string;
  ENV?: string;
  FRONTEND_URL?: string;
}

export interface Variables {
  userId: string;
  externalKeyPrefix?: string;
  /** Only set by authorizedImage after all route permission checks pass. */
  revalidatedImage?: boolean;
  /** Authenticated user's Google email, resolved by authMiddleware. */
  userEmail: string | null;
}

export interface StandardErrorResponse {
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
}

// DrawData JSON Schema (v1.3.0)
export interface Stroke {
  color: string;
  width: number;
  opacity?: number;
  points: [number, number, number][]; // [x, y, pressure]
  tool?: 'pen' | 'highlighter';
}

export interface EraserMask {
  strokeIdx: number;
  segmentRange: [number, number][]; // [startT, endT] in [0, 1]
}

export interface DrawData {
  strokes: Stroke[];
  eraserMasks: EraserMask[];
  baseWidth?: number;
  baseHeight?: number;
  calcSpaceHeight?: number;
  expansions?: { addedHeight: number; atY: number }[];
}

export interface VectorClock {
  clientId: string;
  seq: number;
}

// Taxonomy Node Types
export interface TaxonomyNode {
  id: string;
  user_id?: string | null;
  parent_id: string | null;
  label: string;
  level: number;
  children?: TaxonomyNode[];
}

// Database Row Types
export interface UserRow {
  id: string;
  email: string;
  name: string | null;
  created_at: string;
}

export interface ApiKeyRow {
  key_hash: string;
  key_prefix: string;
  user_id: string;
  description: string | null;
  created_at: string;
}

export interface ItemRow {
  id: string;
  user_id: string;
  type: string;
  topic_id: string | null;
  keywords: string | null;
  keyword_tokens: string | null;
  source: string | null;
  image_url: string;
  draw_data: string | null;
  typed_notes: string | null;
  status: 'processing' | 'unsolved' | 'resolved' | 'archived';
  review_count: number;
  starred?: number;
  vector_clock: string | null;
  content_seq: number;
  draw_seq: number;
  notes_seq: number;
  updated_at: string;
  created_at: string;
}

export interface ShareRow {
  token: string;
  item_id: string;
  user_id: string;
  allow_ink: number;
  allow_notes: number;
  expires_at: string | null;
  created_at: string;
}
