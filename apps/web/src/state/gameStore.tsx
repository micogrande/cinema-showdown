import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { io, type Socket } from 'socket.io-client';
import type {
  BasicAck,
  ClientToServerEvents,
  JoinOrCreateAck,
  MovieSummary,
  PlayerPublic,
  RoomEventPayload,
  RoomPublicState,
  RoomSettings,
  RoomToastPayload,
  SearchMoviesAck,
  ServerToClientEvents,
  SubmitMovieAck,
  ToastType,
} from '@cinema-showdown/shared';
import {
  clearStoredSession,
  loadStoredSession,
  saveLastUsername,
  saveStoredSession,
} from './sessionStorage';

export type ConnectionStatus =
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'disconnected';

export interface ToastItem {
  id: string;
  type: ToastType;
  message: string;
}

export interface GameContextValue {
  room: RoomPublicState | null;
  playerId: string | null;
  me: PlayerPublic | null;
  isHost: boolean;
  isMyTurn: boolean;
  hasSubmittedThisRound: boolean;
  connectionStatus: ConnectionStatus;
  isReconnectingSession: boolean;
  serverOffsetMs: number;
  toasts: ToastItem[];
  createLobby: (
    username: string,
    settings?: Partial<RoomSettings>,
  ) => Promise<JoinOrCreateAck>;
  joinLobby: (roomCode: string, username: string) => Promise<JoinOrCreateAck>;
  leaveLobby: () => Promise<void>;
  updateSettings: (patch: Partial<RoomSettings>) => Promise<BasicAck>;
  startGame: () => Promise<BasicAck>;
  submitMovie: (movieId: string) => Promise<SubmitMovieAck>;
  nextRound: () => Promise<BasicAck>;
  playAgain: () => Promise<BasicAck>;
  searchMovies: (query: string, limit?: number) => Promise<MovieSummary[]>;
  pushToast: (type: ToastType, message: string) => void;
  dismissToast: (id: string) => void;
}

type GameSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

const MAX_VISIBLE_TOASTS = 4;
const TOAST_DURATION_MS = 4500;
const CONNECT_WAIT_TIMEOUT_MS = 5000;
const DEFAULT_ACK_TIMEOUT_MS = 10000;
const SEARCH_ACK_TIMEOUT_MS = 6000;
const LEAVE_ACK_TIMEOUT_MS = 2500;

const GameContext = createContext<GameContextValue | null>(null);

function resolveServerUrl(): string | undefined {
  const rawUrl: unknown = import.meta.env.VITE_SERVER_URL;
  if (typeof rawUrl === 'string' && rawUrl.trim().length > 0) {
    return rawUrl.trim();
  }
  return undefined;
}

function setUrlRoomCode(roomCode: string): void {
  if (typeof window === 'undefined') {
    return;
  }

  try {
    const url = new URL(window.location.href);
    if (url.searchParams.get('room') === roomCode) {
      return;
    }
    url.searchParams.set('room', roomCode);
    const nextUrl = `${url.pathname}${url.search}${url.hash}`;
    window.history.replaceState(window.history.state, '', nextUrl);
  } catch {
    // Ignore history API restrictions in sandboxed environments.
  }
}

function clearUrlRoomCode(onlyIfMatches?: string): void {
  if (typeof window === 'undefined') {
    return;
  }

  try {
    const url = new URL(window.location.href);
    const current = url.searchParams.get('room');
    if (current === null) {
      return;
    }
    if (
      onlyIfMatches !== undefined &&
      current.toUpperCase() !== onlyIfMatches.toUpperCase()
    ) {
      return;
    }
    url.searchParams.delete('room');
    const nextUrl = `${url.pathname}${url.search}${url.hash}`;
    window.history.replaceState(window.history.state, '', nextUrl);
  } catch {
    // Ignore history API restrictions in sandboxed environments.
  }
}

export function GameProvider({
  children,
}: {
  children: React.ReactNode;
}): JSX.Element {
  const [room, setRoom] = useState<RoomPublicState | null>(null);
  const [playerId, setPlayerId] = useState<string | null>(null);
  const [connectionStatus, setConnectionStatus] =
    useState<ConnectionStatus>('connecting');
  const [isReconnectingSession, setIsReconnectingSession] = useState<boolean>(
    () => loadStoredSession() !== null,
  );
  const [serverOffsetMs, setServerOffsetMs] = useState<number>(0);
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const socketRef = useRef<GameSocket | null>(null);
  const inRoomRef = useRef<boolean>(false);
  const sessionGenerationRef = useRef<number>(0);
  const pendingManualAuthCountRef = useRef<number>(0);
  const toastCounterRef = useRef<number>(0);
  const toastTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(
    new Map(),
  );

  const syncServerClock = useCallback((serverNow: number | undefined) => {
    if (typeof serverNow === 'number' && Number.isFinite(serverNow)) {
      setServerOffsetMs(serverNow - Date.now());
    }
  }, []);

  const dismissToast = useCallback((id: string) => {
    const timer = toastTimersRef.current.get(id);
    if (timer !== undefined) {
      clearTimeout(timer);
      toastTimersRef.current.delete(id);
    }
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const pushToast = useCallback(
    (type: ToastType, message: string) => {
      const trimmed = message.trim();
      if (trimmed.length === 0) {
        return;
      }

      const id = `toast-${++toastCounterRef.current}-${Date.now()}`;
      const nextToast: ToastItem = { id, type, message: trimmed };

      setToasts((prev) => {
        const combined = [...prev, nextToast];
        if (combined.length > MAX_VISIBLE_TOASTS) {
          const evicted = combined.slice(0, combined.length - MAX_VISIBLE_TOASTS);
          for (const item of evicted) {
            const oldTimer = toastTimersRef.current.get(item.id);
            if (oldTimer !== undefined) {
              clearTimeout(oldTimer);
              toastTimersRef.current.delete(item.id);
            }
          }
          return combined.slice(combined.length - MAX_VISIBLE_TOASTS);
        }
        return combined;
      });

      const timer = setTimeout(() => {
        toastTimersRef.current.delete(id);
        setToasts((prev) => prev.filter((item) => item.id !== id));
      }, TOAST_DURATION_MS);

      toastTimersRef.current.set(id, timer);
    },
    [],
  );

  // Clean up all pending toast timers on unmount.
  useEffect(() => {
    const timers = toastTimersRef.current;
    return () => {
      for (const timer of timers.values()) {
        clearTimeout(timer);
      }
      timers.clear();
    };
  }, []);

  const applyRoomSnapshot = useCallback(
    (nextRoom: RoomPublicState) => {
      syncServerClock(nextRoom.serverNow);
      setRoom(nextRoom);
    },
    [syncServerClock],
  );

  const waitForConnectedSocket = useCallback(
    (timeoutMs = CONNECT_WAIT_TIMEOUT_MS): Promise<GameSocket | null> => {
      const socket = socketRef.current;
      if (!socket) {
        return Promise.resolve(null);
      }
      if (socket.connected) {
        return Promise.resolve(socket);
      }
      if (socket.disconnected) {
        socket.connect();
      }

      return new Promise((resolve) => {
        let settled = false;

        const finish = (connectedSocket: GameSocket | null) => {
          if (settled) {
            return;
          }
          settled = true;
          clearTimeout(timer);
          socket.off('connect', onConnect);
          resolve(connectedSocket);
        };

        const onConnect = () => {
          finish(socket);
        };

        const timer = setTimeout(() => {
          finish(null);
        }, timeoutMs);

        socket.once('connect', onConnect);
      });
    },
    [],
  );

  // Initialize a single typed Socket.IO connection and subscribe to lifecycle/game events.
  useEffect(() => {
    let active = true;
    const serverUrl = resolveServerUrl();
    const socketOptions = {
      autoConnect: true,
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 600,
      reconnectionDelayMax: 4000,
    };

    const socket: GameSocket = serverUrl
      ? io(serverUrl, socketOptions)
      : io(socketOptions);

    socketRef.current = socket;
    setConnectionStatus(socket.connected ? 'connected' : 'connecting');

    let reconnectTimeoutId: ReturnType<typeof setTimeout> | null = null;

    const attemptStoredSessionReconnect = () => {
      if (pendingManualAuthCountRef.current > 0) {
        return;
      }

      const stored = loadStoredSession();
      if (!stored) {
        if (active) {
          setIsReconnectingSession(false);
        }
        return;
      }

      const generation = ++sessionGenerationRef.current;
      if (active) {
        setIsReconnectingSession(true);
      }

      if (reconnectTimeoutId !== null) {
        clearTimeout(reconnectTimeoutId);
      }

      let settled = false;
      const timeoutId = setTimeout(() => {
        if (settled || !active || sessionGenerationRef.current !== generation) {
          return;
        }
        settled = true;
        if (reconnectTimeoutId === timeoutId) {
          reconnectTimeoutId = null;
        }
        setIsReconnectingSession(false);
      }, DEFAULT_ACK_TIMEOUT_MS);
      reconnectTimeoutId = timeoutId;

      socket.emit(
        'lobby:reconnect',
        {
          roomCode: stored.roomCode,
          sessionToken: stored.sessionToken,
        },
        (ack: JoinOrCreateAck) => {
          if (settled) {
            return;
          }
          settled = true;
          clearTimeout(timeoutId);
          if (reconnectTimeoutId === timeoutId) {
            reconnectTimeoutId = null;
          }

          if (!active || sessionGenerationRef.current !== generation) {
            return;
          }

          if (ack.ok) {
            inRoomRef.current = true;
            syncServerClock(ack.serverNow ?? ack.room.serverNow);
            setRoom(ack.room);
            setPlayerId(ack.playerId);

            const resolvedUsername =
              ack.room.players.find((p) => p.id === ack.playerId)?.name ??
              stored.username;

            saveStoredSession({
              roomCode: ack.room.roomCode,
              sessionToken: ack.sessionToken,
              playerId: ack.playerId,
              username: resolvedUsername,
            });
            setUrlRoomCode(ack.room.roomCode);
            setIsReconnectingSession(false);
          } else {
            inRoomRef.current = false;
            clearStoredSession();
            clearUrlRoomCode(stored.roomCode);
            setRoom(null);
            setPlayerId(null);
            setIsReconnectingSession(false);
            pushToast('info', 'Previous room is no longer active.');
          }
        },
      );
    };

    const handleConnect = () => {
      if (!active) {
        return;
      }
      setConnectionStatus('connected');
      attemptStoredSessionReconnect();
    };

    const handleDisconnect = (reason: Socket.DisconnectReason) => {
      if (!active) {
        return;
      }
      if (reason === 'io client disconnect') {
        setConnectionStatus('disconnected');
        return;
      }
      setConnectionStatus(socket.active ? 'reconnecting' : 'disconnected');
    };

    const handleConnectError = () => {
      if (!active) {
        return;
      }
      setConnectionStatus(socket.active ? 'reconnecting' : 'disconnected');
    };

    const handleReconnectAttempt = () => {
      if (!active) {
        return;
      }
      setConnectionStatus('reconnecting');
    };

    const handleReconnectFailed = () => {
      if (!active) {
        return;
      }
      setConnectionStatus('disconnected');
      setIsReconnectingSession(false);
    };

    const handleRoomState = (nextRoom: RoomPublicState) => {
      if (!active || !inRoomRef.current) {
        return;
      }
      applyRoomSnapshot(nextRoom);
    };

    const handleRoomEvent = (payload: RoomEventPayload) => {
      if (!active || !inRoomRef.current) {
        return;
      }
      applyRoomSnapshot(payload.room);
    };

    const handleRoomToast = (payload: RoomToastPayload) => {
      if (!active) {
        return;
      }
      pushToast(payload.type, payload.message);
    };

    socket.on('connect', handleConnect);
    socket.on('disconnect', handleDisconnect);
    socket.on('connect_error', handleConnectError);
    socket.io.on('reconnect_attempt', handleReconnectAttempt);
    socket.io.on('reconnect_error', handleReconnectAttempt);
    socket.io.on('reconnect_failed', handleReconnectFailed);

    socket.on('room:state', handleRoomState);
    socket.on('round:started', handleRoomEvent);
    socket.on('round:revealed', handleRoomEvent);
    socket.on('game:finished', handleRoomEvent);
    socket.on('room:toast', handleRoomToast);

    if (socket.connected) {
      handleConnect();
    }

    return () => {
      active = false;
      if (reconnectTimeoutId !== null) {
        clearTimeout(reconnectTimeoutId);
        reconnectTimeoutId = null;
      }
      socket.off('connect', handleConnect);
      socket.off('disconnect', handleDisconnect);
      socket.off('connect_error', handleConnectError);
      socket.io.off('reconnect_attempt', handleReconnectAttempt);
      socket.io.off('reconnect_error', handleReconnectAttempt);
      socket.io.off('reconnect_failed', handleReconnectFailed);

      socket.off('room:state', handleRoomState);
      socket.off('round:started', handleRoomEvent);
      socket.off('round:revealed', handleRoomEvent);
      socket.off('game:finished', handleRoomEvent);
      socket.off('room:toast', handleRoomToast);

      socket.disconnect();
      if (socketRef.current === socket) {
        socketRef.current = null;
      }
    };
  }, [applyRoomSnapshot, pushToast, syncServerClock]);

  const handleJoinOrCreateSuccess = useCallback(
    (ack: Extract<JoinOrCreateAck, { ok: true }>, fallbackUsername: string) => {
      inRoomRef.current = true;
      syncServerClock(ack.serverNow ?? ack.room.serverNow);
      setRoom(ack.room);
      setPlayerId(ack.playerId);
      setIsReconnectingSession(false);

      const resolvedUsername =
        ack.room.players.find((p) => p.id === ack.playerId)?.name ??
        fallbackUsername.trim();

      saveStoredSession({
        roomCode: ack.room.roomCode,
        sessionToken: ack.sessionToken,
        playerId: ack.playerId,
        username: resolvedUsername,
      });
      saveLastUsername(resolvedUsername);
      setUrlRoomCode(ack.room.roomCode);
    },
    [syncServerClock],
  );

  const createLobby = useCallback(
    async (
      username: string,
      settings?: Partial<RoomSettings>,
    ): Promise<JoinOrCreateAck> => {
      pendingManualAuthCountRef.current += 1;
      sessionGenerationRef.current += 1;

      try {
        const socket = await waitForConnectedSocket();
        if (!socket) {
          return {
            ok: false,
            error: 'Unable to connect to the game server. Please try again.',
          };
        }

        const generation = ++sessionGenerationRef.current;

        return await new Promise<JoinOrCreateAck>((resolve) => {
          let settled = false;
          const timer = setTimeout(() => {
            if (settled) {
              return;
            }
            settled = true;
            resolve({
              ok: false,
              error: 'Server request timed out. Please try again.',
            });
          }, DEFAULT_ACK_TIMEOUT_MS);

          const payload =
            settings !== undefined ? { username, settings } : { username };

          socket.emit('lobby:create', payload, (ack: JoinOrCreateAck) => {
            if (settled) {
              return;
            }
            settled = true;
            clearTimeout(timer);

            if (ack.ok && sessionGenerationRef.current === generation) {
              handleJoinOrCreateSuccess(ack, username);
            }
            resolve(ack);
          });
        });
      } finally {
        pendingManualAuthCountRef.current = Math.max(
          0,
          pendingManualAuthCountRef.current - 1,
        );
      }
    },
    [handleJoinOrCreateSuccess, waitForConnectedSocket],
  );

  const joinLobby = useCallback(
    async (roomCode: string, username: string): Promise<JoinOrCreateAck> => {
      pendingManualAuthCountRef.current += 1;
      sessionGenerationRef.current += 1;

      try {
        const socket = await waitForConnectedSocket();
        if (!socket) {
          return {
            ok: false,
            error: 'Unable to connect to the game server. Please try again.',
          };
        }

        const generation = ++sessionGenerationRef.current;

        return await new Promise<JoinOrCreateAck>((resolve) => {
          let settled = false;
          const timer = setTimeout(() => {
            if (settled) {
              return;
            }
            settled = true;
            resolve({
              ok: false,
              error: 'Server request timed out. Please try again.',
            });
          }, DEFAULT_ACK_TIMEOUT_MS);

          socket.emit(
            'lobby:join',
            { roomCode, username },
            (ack: JoinOrCreateAck) => {
              if (settled) {
                return;
              }
              settled = true;
              clearTimeout(timer);

              if (ack.ok && sessionGenerationRef.current === generation) {
                handleJoinOrCreateSuccess(ack, username);
              }
              resolve(ack);
            },
          );
        });
      } finally {
        pendingManualAuthCountRef.current = Math.max(
          0,
          pendingManualAuthCountRef.current - 1,
        );
      }
    },
    [handleJoinOrCreateSuccess, waitForConnectedSocket],
  );

  const leaveLobby = useCallback(async (): Promise<void> => {
    sessionGenerationRef.current += 1;
    inRoomRef.current = false;

    clearStoredSession();
    clearUrlRoomCode();
    setRoom(null);
    setPlayerId(null);
    setIsReconnectingSession(false);

    const socket = socketRef.current;
    if (!socket || !socket.connected) {
      return;
    }

    await new Promise<void>((resolve) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) {
          return;
        }
        settled = true;
        resolve();
      }, LEAVE_ACK_TIMEOUT_MS);

      socket.emit('lobby:leave', () => {
        if (settled) {
          return;
        }
        settled = true;
        clearTimeout(timer);
        resolve();
      });
    });
  }, []);

  const updateSettings = useCallback(
    async (patch: Partial<RoomSettings>): Promise<BasicAck> => {
      const socket = await waitForConnectedSocket();
      if (!socket) {
        return {
          ok: false,
          error: 'Not connected to the game server. Please try again.',
        };
      }

      return new Promise<BasicAck>((resolve) => {
        let settled = false;
        const timer = setTimeout(() => {
          if (settled) {
            return;
          }
          settled = true;
          resolve({
            ok: false,
            error: 'Settings update timed out. Please try again.',
          });
        }, DEFAULT_ACK_TIMEOUT_MS);

        socket.emit('lobby:updateSettings', patch, (ack: BasicAck) => {
          if (settled) {
            return;
          }
          settled = true;
          clearTimeout(timer);
          resolve(ack);
        });
      });
    },
    [waitForConnectedSocket],
  );

  const emitNoPayloadBasicEvent = useCallback(
    async (
      event: 'game:start' | 'game:nextRound' | 'game:playAgain',
    ): Promise<BasicAck> => {
      const socket = await waitForConnectedSocket();
      if (!socket) {
        return {
          ok: false,
          error: 'Not connected to the game server. Please try again.',
        };
      }

      return new Promise<BasicAck>((resolve) => {
        let settled = false;
        const timer = setTimeout(() => {
          if (settled) {
            return;
          }
          settled = true;
          resolve({
            ok: false,
            error: 'Server request timed out. Please try again.',
          });
        }, DEFAULT_ACK_TIMEOUT_MS);

        socket.emit(event, (ack: BasicAck) => {
          if (settled) {
            return;
          }
          settled = true;
          clearTimeout(timer);
          resolve(ack);
        });
      });
    },
    [waitForConnectedSocket],
  );

  const startGame = useCallback(
    () => emitNoPayloadBasicEvent('game:start'),
    [emitNoPayloadBasicEvent],
  );

  const nextRound = useCallback(
    () => emitNoPayloadBasicEvent('game:nextRound'),
    [emitNoPayloadBasicEvent],
  );

  const playAgain = useCallback(
    () => emitNoPayloadBasicEvent('game:playAgain'),
    [emitNoPayloadBasicEvent],
  );

  const submitMovie = useCallback(
    async (movieId: string): Promise<SubmitMovieAck> => {
      const socket = await waitForConnectedSocket();
      if (!socket) {
        return {
          ok: false,
          code: 'ROOM_NOT_FOUND',
          message: 'Not connected to the game server. Please try again.',
        };
      }

      return new Promise<SubmitMovieAck>((resolve) => {
        let settled = false;
        const timer = setTimeout(() => {
          if (settled) {
            return;
          }
          settled = true;
          resolve({
            ok: false,
            code: 'ROOM_NOT_FOUND',
            message: 'Submission timed out. Please try again.',
          });
        }, DEFAULT_ACK_TIMEOUT_MS);

        socket.emit(
          'game:submitMovie',
          { movieId },
          (ack: SubmitMovieAck) => {
            if (settled) {
              return;
            }
            settled = true;
            clearTimeout(timer);
            resolve(ack);
          },
        );
      });
    },
    [waitForConnectedSocket],
  );

  const searchMovies = useCallback(
    async (query: string, limit?: number): Promise<MovieSummary[]> => {
      const trimmed = query.trim();
      if (trimmed.length === 0) {
        return [];
      }

      const socket = await waitForConnectedSocket(3000);
      if (!socket) {
        throw new Error('Not connected to the game server.');
      }

      return new Promise<MovieSummary[]>((resolve, reject) => {
        let settled = false;
        const timer = setTimeout(() => {
          if (settled) {
            return;
          }
          settled = true;
          reject(new Error('Movie search timed out.'));
        }, SEARCH_ACK_TIMEOUT_MS);

        const payload =
          limit !== undefined ? { query: trimmed, limit } : { query: trimmed };

        socket.emit('catalog:search', payload, (ack: SearchMoviesAck) => {
          if (settled) {
            return;
          }
          settled = true;
          clearTimeout(timer);

          if (ack.ok) {
            resolve(ack.results);
          } else {
            reject(new Error(ack.error));
          }
        });
      });
    },
    [waitForConnectedSocket],
  );

  const me = useMemo<PlayerPublic | null>(() => {
    if (!room || !playerId) {
      return null;
    }
    return room.players.find((player) => player.id === playerId) ?? null;
  }, [room, playerId]);

  const isHost = Boolean(room && playerId && room.hostPlayerId === playerId);

  const hasSubmittedThisRound = Boolean(
    room?.currentRound?.submissions.find(
      (submission) =>
        submission.playerId === playerId && submission.status !== 'pending',
    ),
  );

  const isMyTurn = useMemo<boolean>(() => {
    if (
      !room ||
      room.phase !== 'round_active' ||
      !room.currentRound ||
      !playerId
    ) {
      return false;
    }

    if (room.currentRound.gameMode === 'turn_based') {
      return room.currentRound.activePlayerId === playerId;
    }

    if (room.currentRound.gameMode === 'simultaneous') {
      return !hasSubmittedThisRound;
    }

    return false;
  }, [room, playerId, hasSubmittedThisRound]);

  const contextValue = useMemo<GameContextValue>(
    () => ({
      room,
      playerId,
      me,
      isHost,
      isMyTurn,
      hasSubmittedThisRound,
      connectionStatus,
      isReconnectingSession,
      serverOffsetMs,
      toasts,
      createLobby,
      joinLobby,
      leaveLobby,
      updateSettings,
      startGame,
      submitMovie,
      nextRound,
      playAgain,
      searchMovies,
      pushToast,
      dismissToast,
    }),
    [
      room,
      playerId,
      me,
      isHost,
      isMyTurn,
      hasSubmittedThisRound,
      connectionStatus,
      isReconnectingSession,
      serverOffsetMs,
      toasts,
      createLobby,
      joinLobby,
      leaveLobby,
      updateSettings,
      startGame,
      submitMovie,
      nextRound,
      playAgain,
      searchMovies,
      pushToast,
      dismissToast,
    ],
  );

  return (
    <GameContext.Provider value={contextValue}>{children}</GameContext.Provider>
  );
}

export function useGame(): GameContextValue {
  const ctx = useContext(GameContext);
  if (!ctx) {
    throw new Error('useGame must be used within a GameProvider');
  }
  return ctx;
}
