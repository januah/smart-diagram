import { describe, expect, it } from "vitest";
import { PNG } from "pngjs";
import {
  BRAND_ICONS,
  getTemplate,
  inferBrandIcon,
  resolveNodeIcon,
} from "@smart-diagram/shared";
import { renderDocumentToSvg } from "../../apps/api/src/exports/renderSvg.js";
import { svgToPng } from "../../apps/api/src/exports/rasterize.js";

describe("authentic cloud & infra brand icons", () => {
  it("bundles sanitized multi-color SVGs with unique namespaced IDs", () => {
    expect(BRAND_ICONS.length).toBeGreaterThanOrEqual(50);
    const seenIds = new Set<string>();
    const seenSvgIds = new Set<string>();

    for (const ic of BRAND_ICONS) {
      expect(seenIds.has(ic.id)).toBe(false);
      seenIds.add(ic.id);
      expect(ic.viewBox).toMatch(/^0 0 [\d.]+ [\d.]+$/);
      expect(ic.svgContent).toBeTruthy();
      expect(ic.svgContent).not.toMatch(/<script/i);
      expect(ic.svgContent).not.toMatch(/\bon[a-z]+=/i);
      expect(ic.svgContent).not.toMatch(/https?:\/\//i);

      const idRe = /\bid="([^"]+)"/g;
      let m: RegExpExecArray | null;
      while ((m = idRe.exec(ic.svgContent!)) !== null) {
        expect(seenSvgIds.has(m[1]!), `colliding SVG id ${m[1]} in ${ic.id}`).toBe(false);
        seenSvgIds.add(m[1]!);
      }
    }
  });

  it("auto-matches AWS, Azure, GCP, Google Maps, and infra logos from label and subtitle", () => {
    expect(inferBrandIcon("service", "Compute", "EC2 instance")).toBe("aws:ec2");
    expect(inferBrandIcon("service", "Worker", "AWS Lambda")).toBe("aws:lambda");
    expect(inferBrandIcon("service", "Prompt API", "Amazon Bedrock")).toBe("aws:bedrock");
    expect(inferBrandIcon("service", "Deployment", "AWS CloudFormation")).toBe("aws:cloudformation");
    expect(inferBrandIcon("service", "Orchestrator", "Step Functions workflow")).toBe("aws:step-functions");
    expect(inferBrandIcon("service", "Images", "Amazon ECR")).toBe("aws:elastic-container-registry");
    expect(inferBrandIcon("storage", "Shared files", "Amazon EFS")).toBe("aws:efs");
    expect(inferBrandIcon("service", "Search", "OpenSearch cluster")).toBe("aws:opensearch-service");
    expect(inferBrandIcon("database", "Warehouse", "Amazon Redshift")).toBe("aws:redshift");
    expect(inferBrandIcon("storage", "Bucket", "Amazon S3")).toBe("aws:s3");
    expect(inferBrandIcon("database", "DB", "Aurora RDS")).toBe("aws:rds");
    expect(inferBrandIcon("queue", "Kafka Settlement Bus", "Amazon MSK")).toBe("aws:msk");
    expect(inferBrandIcon("service", "AWS Cognito", "OAuth2/OIDC")).toBe("aws:cognito");
    expect(inferBrandIcon("queue", "Domain Bus", "AWS EventBridge")).toBe("aws:eventbridge");
    expect(inferBrandIcon("queue", "Telemetry", "AWS Kinesis")).toBe("aws:kinesis");
    expect(inferBrandIcon("service", "App", "Azure Functions")).toBe("azure:functions");
    expect(inferBrandIcon("service", "Web", "Azure App Service")).toBe("azure:app-services");
    expect(inferBrandIcon("service", "Ingress", "Azure Application Gateway")).toBe("azure:application-gateways");
    expect(inferBrandIcon("service", "Jobs", "Azure Container Apps")).toBe("azure:container-apps-environments");
    expect(inferBrandIcon("service", "Events", "Azure Event Grid")).toBe("azure:event-grid-topics");
    expect(inferBrandIcon("service", "Workflow", "Azure Logic Apps")).toBe("azure:logic-apps");
    expect(inferBrandIcon("service", "Telemetry", "Azure Monitor")).toBe("azure:monitor");
    expect(inferBrandIcon("database", "Store", "Cosmos DB")).toBe("azure:cosmos-db");
    expect(inferBrandIcon("service", "Edge", "Azure Front Door")).toBe("azure:front-door");
    expect(inferBrandIcon("service", "Cluster", "GKE Autopilot")).toBe("gcp:gke");
    expect(inferBrandIcon("database", "Warehouse", "BigQuery")).toBe("gcp:bigquery");
    expect(inferBrandIcon("service", "Route & ETA Service", "Google Routes API")).toBe("gcp:google-maps");
    expect(inferBrandIcon("service", "Fleet Dispatch Web UI", "Maps JS API")).toBe("gcp:google-maps");
    expect(inferBrandIcon("database", "TimescaleDB", "Location History")).toBe("infra:postgresql");
    expect(inferBrandIcon("storage", "Cache", "Redis")).toBe("infra:redis");
    expect(inferBrandIcon("queue", "Event Bus", "Kafka / SQS")).toBe("infra:kafka");
    expect(inferBrandIcon("service", "Gateway", "Kubernetes Ingress")).toBe("infra:kubernetes");
    expect(inferBrandIcon("service", "Generic Widget", "Internal service")).toBeUndefined();

    // Auto-upgrade stored generic icons when label/subtitle matches a brand logo.
    expect(resolveNodeIcon("data:cache", "storage", "Redis Geo Cache", "Live Locations")).toBe("infra:redis");
    expect(resolveNodeIcon("data:queue", "queue", "Kafka Event Bus", "Telemetry Stream")).toBe("infra:kafka");
    expect(resolveNodeIcon("data:database", "database", "TimescaleDB", "Location History")).toBe("infra:postgresql");
    expect(resolveNodeIcon("network:globe", "service", "Fleet Dispatch Web UI", "Maps JS API")).toBe("gcp:google-maps");
    // Preserve explicit brand icon selection.
    expect(resolveNodeIcon("aws:sqs", "queue", "Kafka / SQS")).toBe("aws:sqs");
    // Preserve explicit generic icon when no brand matches.
    expect(resolveNodeIcon("security:shield", "service", "Custom Guard")).toBe("security:shield");
  });

  it("renders multi-color AWS/Azure/3D brand logos into crisp 3x PNGs via resvg", async () => {
    const awsDoc = getTemplate("aws-multi-az").document;
    const awsSvg = await renderDocumentToSvg(structuredClone(awsDoc));
    expect(awsSvg).toContain("sd-ic-aws-ec2-");
    const awsPng = svgToPng(awsSvg, { scale: 3 });
    const parsedAws = PNG.sync.read(awsPng);
    expect(parsedAws.width).toBeGreaterThan(800);
    expect(parsedAws.height).toBeGreaterThan(400);

    const layeredDoc = getTemplate("layered-n-tier").document;
    const layered3dSvg = await renderDocumentToSvg(structuredClone(layeredDoc), { view3d: true });
    expect(layered3dSvg).toContain("<polygon");
    expect(layered3dSvg.toLowerCase()).toContain("#336791");
    const layeredPng = svgToPng(layered3dSvg, { scale: 3 });
    const parsed3d = PNG.sync.read(layeredPng);
    expect(parsed3d.width).toBeGreaterThan(1000);
    expect(parsed3d.height).toBeGreaterThan(800);
  });
});
