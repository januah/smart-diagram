import express, {
  type Request,
  type Response,
  type NextFunction,
  type RequestHandler,
  type Router,
} from "express";
import cors from "cors";
import { env } from "./env.js";
import { projectsRouter } from "./routes/projects.js";
import { diagramsRouter, projectDiagramsRouter } from "./routes/diagrams.js";
import { revisionsRouter } from "./routes/revisions.js";
import { ollamaRouter } from "./routes/ollama.js";
import { generationRouter } from "./routes/generation.js";
import { attachmentsRouter } from "./routes/attachments.js";
import { exportRouter } from "./routes/export.js";
import { DiagramNotFoundError, runMigrations } from "./db/index.js";

/**
 * Express 4 does not forward rejected promises from async handlers to the error
 * middleware (on this Node version they become unhandled rejections that kill
 * the process). Wrap every API router so domain errors (404/409) reach the
 * global error handler below.
 */
type AnyHandler = (req: Request, res: Response, next: NextFunction) => unknown;

function wrapHandler(handler: AnyHandler): RequestHandler {
  const wrapped: RequestHandler = (req, res, next) => {
    try {
      const result = handler(req, res, next);
      if (result instanceof Promise) result.catch(next);
    } catch (err) {
      next(err);
    }
  };
  return wrapped;
}

function asyncRouter(router: Router): Router {
  for (const layer of router.stack) {
    const route = (layer as { route?: { stack: { handle: unknown }[] } }).route;
    if (!route) continue;
    for (const fn of route.stack) {
      if (typeof fn.handle === "function") {
        fn.handle = wrapHandler(fn.handle as AnyHandler);
      }
    }
  }
  return router;
}

const app = express();

app.use(cors({ origin: env.corsOrigin }));
app.use(express.json({ limit: `${env.maxUploadMb * 1024 * 1024}` }));

app.get("/api/health", (_req, res) => {
  res.json({ status: "ok", version: "0.1.0" });
});

app.use("/api/projects", asyncRouter(projectsRouter));
app.use("/api/diagrams", asyncRouter(diagramsRouter));
// PRD §8: GET/POST /projects/:id/diagrams (canonical nested form).
app.use("/api/projects/:id/diagrams", asyncRouter(projectDiagramsRouter));
app.use("/api/revisions", asyncRouter(revisionsRouter));
app.use("/api/ollama", asyncRouter(ollamaRouter));
app.use("/api/generation", asyncRouter(generationRouter));
app.use(asyncRouter(attachmentsRouter));
app.use(asyncRouter(exportRouter));

// Global error handler (PRD §8): map domain errors to their contract statuses.
app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof DiagramNotFoundError) {
    res.status(404).json({ error: { code: "not_found", message: err.message } });
    return;
  }
  if (err.name === "StaleRevisionError") {
    res.status(409).json({ error: { code: "stale_revision", message: err.message } });
    return;
  }
  console.error(err);
  res.status(500).json({ error: { code: "internal_error", message: err.message } });
});

async function bootstrap(): Promise<void> {
  try {
    await runMigrations();
  } catch (err) {
    console.error(`[db] migrations failed: ${(err as Error).message}`);
    process.exit(1);
  }

  app.listen(env.port, () => {
    console.log(`smart-diagram api listening on http://127.0.0.1:${env.port}`);
  });
}

bootstrap();

export { app };
