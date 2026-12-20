import express, {
  type Request,
  type Response,
  type NextFunction,
  type RequestHandler,
  type Router,
} from "express";
import cors from "cors";
import { projectsRouter } from "../../apps/api/src/routes/projects.js";
import { diagramsRouter, projectDiagramsRouter } from "../../apps/api/src/routes/diagrams.js";
import { revisionsRouter } from "../../apps/api/src/routes/revisions.js";
import { attachmentsRouter } from "../../apps/api/src/routes/attachments.js";
import { exportRouter } from "../../apps/api/src/routes/export.js";
import { techStackRouter } from "../../apps/api/src/routes/techStack.js";
import { backupRouter } from "../../apps/api/src/routes/backup.js";
import { generationRouter } from "../../apps/api/src/routes/generation.js";
import { ollamaRouter } from "../../apps/api/src/routes/ollama.js";
import { templatesRouter } from "../../apps/api/src/routes/templates.js";
import { API_PREFIX } from "../../apps/api/src/paths.js";
import { DiagramNotFoundError } from "../../apps/api/src/db/index.js";

type AnyHandler = (req: Request, res: Response, next: NextFunction) => unknown;

/** Same async-handler wrapping as apps/api/src/server.ts (Express 4 does not
 *  forward rejected promises from async handlers to the error middleware). */
function asyncRouter(router: Router): Router {
  for (const layer of router.stack) {
    const route = (layer as { route?: { stack: { handle: unknown }[] } }).route;
    if (!route) continue;
    for (const fn of route.stack) {
      if (typeof fn.handle === "function") {
        const original = fn.handle as AnyHandler;
        fn.handle = ((req: Request, res: Response, next: NextFunction) => {
          try {
            const result = original(req, res, next);
            if (result instanceof Promise) result.catch(next);
          } catch (err) {
            next(err);
          }
        }) as RequestHandler;
      }
    }
  }
  return router;
}

/**
 * Mirrors the router wiring of apps/api/src/server.ts WITHOUT importing it:
 * server.ts calls app.listen()/bootstrap() at import time, which is fine for
 * the dev server but unsuitable for supertest. Keep this in sync when server.ts
 * gains routers.
 */
export function createTestApp(): express.Express {
  const app = express();
  app.use(cors());
  app.use(express.json({ limit: "10mb" }));

  app.get("/api/health", (_req, res) => {
    res.json({ status: "ok" });
  });
  app.get(`${API_PREFIX}/health`, (_req, res) => {
    res.json({ status: "ok" });
  });

  // Routers register their own full paths (both /api/v1/... and the legacy
  // /api/... form), so they are mounted at the app root — mirroring server.ts.
  app.use(asyncRouter(projectsRouter));
  app.use(asyncRouter(diagramsRouter));
  app.use(asyncRouter(projectDiagramsRouter));
  app.use(asyncRouter(revisionsRouter));
  app.use(asyncRouter(generationRouter));
  app.use(asyncRouter(ollamaRouter));
  app.use(asyncRouter(attachmentsRouter));
  app.use(asyncRouter(exportRouter));
  app.use(asyncRouter(techStackRouter));
  app.use(asyncRouter(backupRouter));
  app.use(asyncRouter(templatesRouter));

  // Same domain-error mapping as server.ts.
  app.use((err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    if (err instanceof DiagramNotFoundError) {
      res.status(404).json({ error: { code: "not_found", message: err.message } });
      return;
    }
    if (err.name === "StaleRevisionError") {
      res.status(409).json({ error: { code: "stale_revision", message: err.message } });
      return;
    }
    res.status(500).json({ error: { code: "internal_error", message: err.message } });
  });

  return app;
}