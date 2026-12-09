import type { FastifyInstance } from "fastify";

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
): void {
  app.post<{ Params: { organizationId: string } }>(
    "/api/v1/organizations/:organizationId/exports",
    async (request, reply) => {
      const receipt = await exporter.exportOrganization(
        request.params.organizationId,
      );
      return reply.code(201).send({
        exportId: receipt.exportId,
        tables: receipt.tables,
        objectCount: receipt.objectCount,
      });
    },
  );
}
