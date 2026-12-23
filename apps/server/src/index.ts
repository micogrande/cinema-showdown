import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import cors from 'cors';
import express, {
  type Express,
  type NextFunction,
  type Request,
  type Response,
} from 'express';
import { Server as SocketIOServer } from 'socket.io';
import type {
  ClientToServerEvents,
  ServerToClientEvents,
} from '@cinema-showdown/shared';
import {
  createCatalogService,
  type ICatalogService,
} from './catalog/catalogService.js';
import { RoomManager } from './lobby/roomManager.js';
import {
  broadcastRoomState,
  broadcastToast,
  registerSocketHandlers,
  type TypedSocketServer,
} from './socket/registerHandlers.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DEFAULT_PORT = 3001;
const RAW_CORS_ORIGIN = process.env.CORS_ORIGIN?.trim() ?? '';
const CORS_ORIGINS: string[] | boolean =
  RAW_CORS_ORIGIN.length > 0
    ? RAW_CORS_ORIGIN.split(',')
        .map((origin) => origin.trim())
        .filter((origin) => origin.length > 0)
    : false;
const CORS_OPTIONS =
  Array.isArray(CORS_ORIGINS) && CORS_ORIGINS.length > 0
    ? { origin: CORS_ORIGINS, credentials: true }
    : { origin: true, credentials: false };

export interface CreateServerAppOptions {
  catalog?: ICatalogService;
  catalogPath?: string;
  hostReconnectGraceMs?: number;
  emptyRoomTtlMs?: number;
  rng?: () => number;
  serveStatic?: boolean;
}

export interface ServerAppInstance {
  app: Express;
  httpServer: http.Server;
  io: TypedSocketServer;
  roomManager: RoomManager;
  catalog: ICatalogService;
  close: () => Promise<void>;
}

function extractQueryString(value: unknown): string {
  if (typeof value === 'string') {
    return value;
  }
  if (Array.isArray(value) && typeof value[0] === 'string') {
    return value[0];
  }
  return '';
}

function extractOptionalLimit(value: unknown): number | undefined {
  const raw = extractQueryString(value).trim();
  if (raw.length === 0) {
    return undefined;
  }
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : undefined;
}

export function createServerApp(
  options: CreateServerAppOptions = {},
): ServerAppInstance {
  const catalog: ICatalogService =
    options.catalog ?? createCatalogService(options.catalogPath);

  const app = express();

  app.use(cors(CORS_OPTIONS));
  app.use(express.json());

  app.get('/api/health', (_req: Request, res: Response) => {
    const meta = catalog.getMetadata();
    res.json({
      ok: true,
      service: 'cinema-showdown',
      catalog: {
        movies: meta.movieCount,
        actors: meta.actorCount,
      },
    });
  });

  app.get('/api/movies/search', (req: Request, res: Response) => {
    const query = extractQueryString(req.query.q);
    const limit = extractOptionalLimit(req.query.limit);
    const results = catalog.searchMovies(query, limit);
    res.json({ ok: true, results });
  });

  const shouldServeStatic = options.serveStatic !== false;
  const webDistDir = path.resolve(__dirname, '../../web/dist');
  const webIndexHtml = path.join(webDistDir, 'index.html');
  if (shouldServeStatic && fs.existsSync(webDistDir)) {
    app.use(express.static(webDistDir));
    app.get('*', (req: Request, res: Response, next: NextFunction) => {
      if (
        req.path === '/api' ||
        req.path.startsWith('/api/') ||
        req.path.startsWith('/socket.io')
      ) {
        next();
        return;
      }
      if (!fs.existsSync(webIndexHtml)) {
        next();
        return;
      }
      res.sendFile(webIndexHtml);
    });
  }

  const httpServer = http.createServer(app);
  const io: TypedSocketServer = new SocketIOServer<
    ClientToServerEvents,
    ServerToClientEvents
  >(httpServer, {
    cors: CORS_OPTIONS,
  });

  const roomManager = new RoomManager({
    catalog,
    hostReconnectGraceMs: options.hostReconnectGraceMs,
    emptyRoomTtlMs: options.emptyRoomTtlMs,
    rng: options.rng,
    onRoomStateChanged: (room) => {
      broadcastRoomState(io, room, 'room:state');
    },
    onRoundStarted: (room) => {
      broadcastRoomState(io, room, 'round:started');
    },
    onRoundRevealed: (room) => {
      broadcastRoomState(io, room, 'round:revealed');
    },
    onGameFinished: (room) => {
      broadcastRoomState(io, room, 'game:finished');
    },
    onToast: (roomCode, payload) => {
      broadcastToast(io, roomManager, roomCode, payload);
    },
  });

  registerSocketHandlers(io, roomManager, catalog);

  let closingPromise: Promise<void> | null = null;
  const close = (): Promise<void> => {
    if (closingPromise !== null) {
      return closingPromise;
    }

    closingPromise = (async () => {
      roomManager.dispose();
      io.disconnectSockets(true);

      await new Promise<void>((resolve) => {
        io.close(() => {
          resolve();
        });
      });

      if (httpServer.listening) {
        await new Promise<void>((resolve) => {
          httpServer.close(() => {
            resolve();
          });
        });
      }
    })();

    return closingPromise;
  };

  return { app, httpServer, io, roomManager, catalog, close };
}

function isMainModule(): boolean {
  if (process.argv[1] === undefined) {
    return false;
  }
  try {
    return fs.realpathSync(process.argv[1]) === fs.realpathSync(__filename);
  } catch {
    return path.resolve(process.argv[1]) === path.resolve(__filename);
  }
}

if (isMainModule()) {
  const port = Number(process.env.PORT) || DEFAULT_PORT;
  const server = createServerApp();
  const meta = server.catalog.getMetadata();

  server.httpServer.listen(port, () => {
    console.log(
      `Cinema Showdown server listening on port ${port} (${meta.movieCount} movies, ${meta.actorCount} actors)`,
    );
  });

  let shuttingDown = false;
  const shutdown = (signal: NodeJS.Signals): void => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    console.log(`Received ${signal}, shutting down Cinema Showdown server...`);
    void server.close().finally(() => {
      process.exit(0);
    });
  };

  process.once('SIGINT', () => shutdown('SIGINT'));
  process.once('SIGTERM', () => shutdown('SIGTERM'));
}
