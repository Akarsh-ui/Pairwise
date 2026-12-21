import { relations } from 'drizzle-orm';
import {
  boolean,
  index,
  integer,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

export const users = pgTable(
  'users',
  {
    id: serial('id').primaryKey(),
    uid: text('uid').notNull().unique(),
    email: text('email').notNull().unique(),
    name: text('name').notNull(),
    role: text('role').notNull(), // 'mentor' | 'student' (immutable once persisted)
    passwordHash: text('password_hash'),
    avatarUrl: text('avatar_url'),
    avatarColor: text('avatar_color').notNull().default('cobalt'),
    avatarStyle: text('avatar_style').notNull().default('geometric'),
    resetTokenHash: text('reset_token_hash'),
    resetTokenExpiresAt: timestamp('reset_token_expires_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('users_role_idx').on(table.role),
    index('users_email_idx').on(table.email),
  ],
);

export const profiles = pgTable('profiles', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .notNull()
    .unique()
    .references(() => users.id, { onDelete: 'cascade' }),
  headline: text('headline').default('').notNull(),
  bio: text('bio').default('').notNull(),
  expertise: text('expertise').default('').notNull(),
  timezone: text('timezone').default('UTC').notNull(),
  githubUrl: text('github_url').default('').notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const mentorStudents = pgTable(
  'mentor_students',
  {
    id: serial('id').primaryKey(),
    mentorId: integer('mentor_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    studentId: integer('student_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    notes: text('notes').default('').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('mentor_students_pair_idx').on(table.mentorId, table.studentId),
    index('mentor_students_mentor_idx').on(table.mentorId),
    index('mentor_students_student_idx').on(table.studentId),
  ],
);

export const sessions = pgTable(
  'sessions',
  {
    id: serial('id').primaryKey(),
    publicId: text('public_id').notNull().unique(),
    mentorId: integer('mentor_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    studentId: integer('student_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    title: text('title').notNull(),
    description: text('description').default('').notNull(),
    scheduledAt: timestamp('scheduled_at').notNull(),
    durationMinutes: integer('duration_minutes').notNull().default(45),
    status: text('status').notNull().default('scheduled'), // 'scheduled' | 'waiting' | 'live' | 'ended' | 'expired'
    sharedCodingEnabled: boolean('shared_coding_enabled').notNull().default(false),
    activeLanguage: text('active_language').notNull().default('javascript'),
    invitationTokenHash: text('invitation_token_hash').unique(),
    invitationExpiresAt: timestamp('invitation_expires_at'),
    startedAt: timestamp('started_at'),
    endedAt: timestamp('ended_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('sessions_mentor_idx').on(table.mentorId),
    index('sessions_student_idx').on(table.studentId),
    index('sessions_status_idx').on(table.status),
  ],
);

// Ephemeral active-session messages ONLY — permanently deleted on session end.
export const messages = pgTable(
  'messages',
  {
    id: serial('id').primaryKey(),
    sessionId: integer('session_id')
      .notNull()
      .references(() => sessions.id, { onDelete: 'cascade' }),
    senderId: integer('sender_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    type: text('type').notNull().default('chat'), // 'chat' | 'system'
    content: text('content').notNull(),
    clientTempId: text('client_temp_id'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('messages_session_created_idx').on(table.sessionId, table.createdAt),
    uniqueIndex('messages_session_temp_id_idx').on(
      table.sessionId,
      table.clientTempId,
    ),
  ],
);

// Ephemeral active-session collaborative documents ONLY — permanently deleted on session end.
export const codeDocuments = pgTable(
  'code_documents',
  {
    id: serial('id').primaryKey(),
    sessionId: integer('session_id')
      .notNull()
      .references(() => sessions.id, { onDelete: 'cascade' }),
    filename: text('filename').notNull(),
    language: text('language').notNull().default('javascript'),
    content: text('content').notNull().default(''),
    yjsStateBase64: text('yjs_state_base64').notNull().default(''),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('code_documents_session_file_idx').on(
      table.sessionId,
      table.filename,
    ),
  ],
);

export const usersRelations = relations(users, ({ one, many }) => ({
  profile: one(profiles, {
    fields: [users.id],
    references: [profiles.userId],
  }),
  mentoredSessions: many(sessions, { relationName: 'mentorSessions' }),
  studentSessions: many(sessions, { relationName: 'studentSessions' }),
  sentMessages: many(messages),
}));

export const profilesRelations = relations(profiles, ({ one }) => ({
  user: one(users, {
    fields: [profiles.userId],
    references: [users.id],
  }),
}));

export const sessionsRelations = relations(sessions, ({ one, many }) => ({
  mentor: one(users, {
    fields: [sessions.mentorId],
    references: [users.id],
    relationName: 'mentorSessions',
  }),
  student: one(users, {
    fields: [sessions.studentId],
    references: [users.id],
    relationName: 'studentSessions',
  }),
  messages: many(messages),
  codeDocuments: many(codeDocuments),
}));

export const messagesRelations = relations(messages, ({ one }) => ({
  session: one(sessions, {
    fields: [messages.sessionId],
    references: [sessions.id],
  }),
  sender: one(users, {
    fields: [messages.senderId],
    references: [users.id],
  }),
}));

export const codeDocumentsRelations = relations(codeDocuments, ({ one }) => ({
  session: one(sessions, {
    fields: [codeDocuments.sessionId],
    references: [sessions.id],
  }),
}));
