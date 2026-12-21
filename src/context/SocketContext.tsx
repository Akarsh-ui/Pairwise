import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { io, type Socket } from 'socket.io-client';
import { useAuth } from './AuthContext';

export type SocketConnectionState =
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'offline';

interface SocketContextValue {
  socket: Socket | null;
  socketState: SocketConnectionState;
  reconnectCount: number;
}

const SocketContext = createContext<SocketContextValue>({
  socket: null,
  socketState: 'offline',
  reconnectCount: 0,
});

const isDev = Boolean(import.meta.env?.DEV);

function logSocketDiag(event: string, detail?: Record<string, unknown>) {
  if (!isDev) return;
  console.debug(`[pairwise:socket] ${event}`, detail ?? {});
}

export function SocketProvider({ children }: { children: ReactNode }) {
  const { user, getSocketToken } = useAuth();
  const [socket, setSocket] = useState<Socket | null>(null);
  const [socketState, setSocketState] =
    useState<SocketConnectionState>('offline');
  const [reconnectCount, setReconnectCount] = useState(0);

  const getTokenRef = useRef(getSocketToken);
  getTokenRef.current = getSocketToken;
  const connectedOnceRef = useRef(false);

  const userId = user?.id ?? null;

  useEffect(() => {
    if (!userId) {
      connectedOnceRef.current = false;
      setSocket(null);
      setSocketState('offline');
      setReconnectCount(0);
      return;
    }

    connectedOnceRef.current = false;
    setSocketState('connecting');

    const s = io({
      // Dynamic auth callback ensures Firebase ID tokens are refreshed on every reconnect.
      auth: (cb) => {
        void getTokenRef
          .current()
          .then((token) => cb({ token: token || '' }))
          .catch(() => cb({ token: '' }));
      },
      // Start with HTTP long-polling and upgrade to WebSocket when the proxy allows it.
      // This avoids WebSocket-first handshake failures behind Cloud Run / preview proxies.
      transports: ['polling', 'websocket'],
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 800,
      reconnectionDelayMax: 6000,
      timeout: 15000,
    });

    setSocket(s);

    const handleConnect = () => {
      const isReconnect = connectedOnceRef.current;
      connectedOnceRef.current = true;
      setSocketState('connected');
      logSocketDiag(isReconnect ? 'reconnected' : 'connected', {
        socketId: s.id,
        userId,
      });
      if (isReconnect) {
        setReconnectCount((c) => c + 1);
      }
    };

    const handleDisconnect = (reason: string) => {
      logSocketDiag('disconnected', { reason });
      if (reason === 'io client disconnect') {
        setSocketState('offline');
      } else {
        setSocketState('reconnecting');
      }
    };

    const handleConnectError = (err: Error) => {
      logSocketDiag('connect_error', { message: err.message });
      setSocketState(
        connectedOnceRef.current ? 'reconnecting' : 'offline',
      );
    };

    const handleReconnectAttempt = (attempt: number) => {
      logSocketDiag('reconnect_attempt', { attempt });
      setSocketState('reconnecting');
    };

    const handleOnline = () => {
      if (!s.connected) {
        setSocketState('reconnecting');
        s.connect();
      }
    };

    const handleOffline = () => {
      setSocketState('offline');
    };

    const handleVisibilityOrFocus = () => {
      if (document.visibilityState === 'visible' && !s.connected && navigator.onLine) {
        setSocketState('reconnecting');
        s.connect();
      }
    };

    s.on('connect', handleConnect);
    s.on('disconnect', handleDisconnect);
    s.on('connect_error', handleConnectError);
    s.io.on('reconnect_attempt', handleReconnectAttempt);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    window.addEventListener('focus', handleVisibilityOrFocus);
    document.addEventListener('visibilitychange', handleVisibilityOrFocus);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('focus', handleVisibilityOrFocus);
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
      s.io.off('reconnect_attempt', handleReconnectAttempt);
      s.off('connect', handleConnect);
      s.off('disconnect', handleDisconnect);
      s.off('connect_error', handleConnectError);
      s.disconnect();
      setSocket(null);
      setSocketState('offline');
      connectedOnceRef.current = false;
    };
  }, [userId]);

  return (
    <SocketContext.Provider value={{ socket, socketState, reconnectCount }}>
      {children}
    </SocketContext.Provider>
  );
}

export function useSocket(): SocketContextValue {
  return useContext(SocketContext);
}
