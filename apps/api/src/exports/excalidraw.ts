/**
 * Deterministic server-side Excalidraw v2 exporter (`*.excalidraw`).
 *
 * Uses the same ELK layered layout and user pin application as SVG exports so
 * architecture, flowchart, ERD, BPMN, and custom scenes match the editor.
 * Sequence diagrams compute deterministic lifeline geometry in shared.
 */

import { documentToExcalidraw, type DiagramDocument } from "@smart-diagram/shared";
import { computeDocumentLayout } from "./renderSvg.js";

export const EXCALIDRAW_CONTENT_TYPE = "application/vnd.excalidraw+json";

export async function renderDocumentToExcalidraw(document: DiagramDocument): Promise<string> {
  const scene =
    document.diagram?.type === "sequence"
      ? documentToExcalidraw(document)
      : documentToExcalidraw(document, await computeDocumentLayout(document));
  return JSON.stringify(scene, null, 2);
}
