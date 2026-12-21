import { initializeApp, getApps, getApp, cert } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import firebaseConfig from '../../firebase-applet-config.json' with { type: 'json' };

function buildAdminApp() {
  if (getApps().length > 0) return getApp();

  const rawServiceAccount = process.env['FIREBASE_SERVICE_ACCOUNT_JSON']?.trim();
  const projectId =
    process.env['FIREBASE_PROJECT_ID']?.trim() || firebaseConfig.projectId;

  if (rawServiceAccount) {
    const parsed = JSON.parse(rawServiceAccount) as {
      project_id?: string;
      client_email?: string;
      private_key?: string;
    };
    return initializeApp({
      credential: cert({
        projectId: parsed.project_id || projectId,
        clientEmail: parsed.client_email,
        privateKey: parsed.private_key?.replace(/\\n/g, '\n'),
      }),
      projectId: parsed.project_id || projectId,
    });
  }

  // verifyIdToken() validates signatures against Google's public certs using projectId alone.
  return initializeApp({ projectId });
}

export const adminAuth = getAuth(buildAdminApp());
