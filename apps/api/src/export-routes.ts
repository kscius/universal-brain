import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import type { CanonicalStore } from "@universal-brain/domain";

export interface ExportReceipt {
  readonly exportId: string;
  readonly tables: number;
  readonly objectCount: number;
}

export interface OrganizationExporter {
  exportOrganization(organizationId: string): Promise<ExportReceipt>;
}

export function registerExportRoutes(
  app: FastifyInstance,
  exporter: OrganizationExporter,
  store: Pick<CanonicalStore, "appendAudit">,
): void {
  app.post<{ Params: { organizationId: string } }>(
    "/api/v1/organizations/:organizationId/exports",
    async (request, reply) => {
      const principal = request.principal;
      if (!principal) return reply.code(401).send({ error: "unauthorized" });
      const receipt = await exporter.exportOrganization(
        request.params.organizationId,
      );
      await store.appendAudit({
        id: randomUUID(),
        organizationId: principal.organizationId,
        actorKeyId: principal.keyId,
        action: "organization.exported",
        targetId: receipt.exportId,
      });
      return reply.code(201).send({
        exportId: receipt.exportId,
        tables: receipt.tables,
        objectCount: receipt.objectCount,
      });
    },
  );
}
