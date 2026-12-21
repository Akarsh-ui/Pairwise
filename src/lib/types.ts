import type { SupportedLanguage } from './languages';

export type { SupportedLanguage };

export type UserRole = 'mentor' | 'student';

export type SessionStatus =
  | 'scheduled'
  | 'waiting'
  | 'live'
  | 'ended'
  | 'cancelled'
  | 'expired';

export type AvatarColor =
  | 'cobalt'
  | 'tangerine'
  | 'citrus'
  | 'lavender'
  | 'ink'
  | 'lime';

export type AvatarStyle = 'geometric' | 'silhouette' | 'initials';

export interface ProfileData {
  headline: string;
  bio: string;
  expertise: string;
  timezone: string;
  githubUrl: string;
}

export interface PersonIdentity {
  id: number;
  name: string;
  email?: string;
  avatarColor: AvatarColor;
  avatarStyle: AvatarStyle;
  headline?: string;
}

export interface PublicUser {
  id: number;
  uid: string;
  email: string;
  name: string;
  role: UserRole;
  avatarColor: AvatarColor;
  avatarStyle: AvatarStyle;
  createdAt: string;
  profile?: ProfileData;
}

export interface SessionSummary {
  publicId: string;
  title: string;
  description: string;
  scheduledAt: string;
  durationMinutes: number;
  status: SessionStatus;
  sharedCodingEnabled: boolean;
  activeLanguage: SupportedLanguage;
  startedAt: string | null;
  endedAt: string | null;
  createdAt: string;
  mentor: PersonIdentity & { email: string };
  student: (PersonIdentity & { email: string }) | null;
  hasInviteLink: boolean;
  inviteExpiresAt: string | null;
}

export interface CodeDocumentMeta {
  id: number;
  filename: string;
  language: SupportedLanguage;
  content: string;
  updatedAt: string;
}

export interface SessionMessage {
  id: number;
  sessionPublicId: string;
  senderId: number | null;
  senderName: string | null;
  senderRole: UserRole | null;
  senderAvatarColor?: AvatarColor;
  senderAvatarStyle?: AvatarStyle;
  type: 'chat' | 'system';
  content: string;
  clientTempId?: string | null;
  createdAt: string;
}

export interface ParticipantPresence {
  userId: number;
  name: string;
  role: UserRole;
  avatarColor: AvatarColor;
  avatarStyle: AvatarStyle;
  color: string;
  socketId: string;
  cursor?: {
    filename: string;
    lineNumber: number;
    column: number;
    selectionEndLineNumber?: number;
    selectionEndColumn?: number;
  };
  audioEnabled?: boolean;
  videoEnabled?: boolean;
}

export interface StudentDirectoryEntry {
  id: number;
  name: string;
  email: string;
  avatarColor: AvatarColor;
  avatarStyle: AvatarStyle;
  linked: boolean;
}

export interface DashboardPayload {
  role: UserRole;
  metrics: {
    upcomingCount: number;
    liveCount: number;
    completedCount: number;
    cancelledCount?: number;
    pendingCount: number;
    totalStudents?: number;
    totalCompletedMinutes: number;
  };
  upcomingSessions: SessionSummary[];
  completedSessions: SessionSummary[];
  cancelledSessions?: SessionSummary[];
  students?: Array<{
    id: number;
    name: string;
    email: string;
    avatarColor: AvatarColor;
    avatarStyle: AvatarStyle;
    headline: string;
    expertise: string;
    sessionCount: number;
    lastSessionAt: string | null;
  }>;
  directoryStudents?: StudentDirectoryEntry[];
  mentors?: Array<{
    id: number;
    name: string;
    email: string;
    avatarColor: AvatarColor;
    avatarStyle: AvatarStyle;
    headline: string;
    bio: string;
    expertise: string;
    sessionCount: number;
  }>;
}

export interface InvitationPreview {
  valid: boolean;
  reason?: 'not_found' | 'expired' | 'ended' | 'cancelled' | 'unauthorized' | 'mentor_only';
  session?: {
    publicId: string;
    title: string;
    description: string;
    scheduledAt: string;
    durationMinutes: number;
    status: SessionStatus;
    mentorName: string;
    mentorAvatarColor: AvatarColor;
    mentorAvatarStyle: AvatarStyle;
  };
}

export type CodeExecutionStatus =
  | 'success'
  | 'compile_error'
  | 'runtime_error'
  | 'timeout'
  | 'error';

export interface CodeExecutionRunner {
  userId: number;
  name: string;
  role: UserRole;
}

export interface CodeExecutionStartedEvent {
  id: string;
  publicId: string;
  filename: string;
  language: SupportedLanguage;
  runBy: CodeExecutionRunner;
  startedAt: string;
}

export interface CodeExecutionResult {
  id: string;
  publicId: string;
  filename: string;
  language: SupportedLanguage;
  provider: 'judge0' | 'wandbox' | 'go-playground';
  compiler: string;
  status: CodeExecutionStatus;
  exitCode: number | null;
  stdout: string;
  stderr: string;
  compileError: string;
  truncated: boolean;
  executionTimeMs: number;
  runBy: CodeExecutionRunner;
  createdAt: string;
}
