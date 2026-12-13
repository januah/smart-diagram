import { Ajv, type ValidateFunction } from "ajv";
import {
  diagramDocumentSchema,
  checkTypeSemantics,
  type DiagramDocument,
  type ValidationResult,
} from "@smart-diagram/shared";

const ajv = new Ajv({ allErrors: true, strict: false });
const validate: ValidateFunction<DiagramDocument> = ajv.compile(diagramDocumentSchema);

/**
 * Full validation boundary (PRD §7: schema + type-specific semantics). Schema
 * errors short-circuit: semantic checks only run on schema-valid documents so
 * their paths are meaningful.
 */
export function validateDocument(body: unknown): ValidationResult {
  const ok = validate(body);
  if (!ok) {
    const errors = (validate.errors ?? []).map((err) => ({
      path: err.instancePath || "/",
      code: err.keyword ?? "invalid",
      message: err.message ?? "invalid",
    }));
    return { valid: false, errors };
  }
  const doc = body as DiagramDocument;
  const nodes = new Set(doc.nodes.map(n=>n.id));
  const groups = new Map(doc.groups.map(g=>[g.id,g]));
  const errors: ValidationResult["errors"] = [];
  const issue = (path:string,message:string) => errors.push({path,message,code:"reference"});
  if(nodes.size !== doc.nodes.length || groups.size !== doc.groups.length ||
    new Set(doc.edges.map(e=>e.id)).size !== doc.edges.length) issue("/", "Use unique IDs within each collection");
  doc.edges.forEach((edge,i)=>{
    if(!nodes.has(edge.source)||!nodes.has(edge.target)) issue("/edges/"+i,"Choose existing source and target nodes");
  });
  doc.nodes.forEach((node,i)=>{
    if(node.groupId && !groups.has(node.groupId)) issue("/nodes/"+i+"/groupId","Unknown group");
  });
  doc.groups.forEach((group,i)=>{
    const seen = new Set([group.id]);
    let id = group.parentId;
    while(id){
      if(seen.has(id) || !groups.has(id)){issue("/groups/"+i+"/parentId","Invalid parent group");break;}
      seen.add(id);
      id=groups.get(id)?.parentId;
    }
  });
  return errors.length ? {valid:false,errors} : checkTypeSemantics(doc);
}

/** Extract attachmentIds from a validated document (PRD §8 reference policy).
 *  Returns an empty array for documents that carry no attachment references. */
export function documentAttachmentIds(document: unknown): string[] {
  const ids = (document as { attachmentIds?: unknown } | null)?.attachmentIds;
  if (!Array.isArray(ids)) return [];
  return ids.filter((id): id is string => typeof id === "string" && id.trim() !== "");
}
