import { TRPCError } from '@trpc/server';
import { getHTTPStatusCodeFromError } from '@trpc/server/http';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Ctx } from './context.ts';
import { notFound } from './errors.ts';
import { getExitByDistribution } from './services/exits.ts';
import { SAMPLE_FILENAME, buildSampleStatement } from './services/sample.ts';
import { renderT5013Csv, renderT5013Pdf } from './tax.ts';

const params = z.object({ distributionId: z.uuid(), recipient: z.union([z.uuid(), z.literal('gp')]) });

/** Plain GET routes, because browsers download files from links. */
export function registerDownloads(app: FastifyInstance, ctx: Ctx): void {
  app.register(async (files) => {
    files.setErrorHandler((error, request, reply) => {
      if (error instanceof z.ZodError) return reply.code(404).type('text/plain').send('Not found');
      if (error instanceof TRPCError) return reply.code(getHTTPStatusCodeFromError(error)).type('text/plain').send(error.message);
      request.log.error(error);
      return reply.code(500).type('text/plain').send('Something went wrong on the server');
    });

    files.get('/files/sample-statement.csv', async (_, reply) => {
      const csv = await buildSampleStatement(ctx);
      return reply.type('text/csv; charset=utf-8').header('content-disposition', `attachment; filename="${SAMPLE_FILENAME}"`).send(csv);
    });

    files.get('/files/t5013/:distributionId/all.csv', async (request, reply) => {
      const exit = await getExitByDistribution(ctx, params.shape.distributionId.parse((request.params as { distributionId: string }).distributionId));
      return reply.type('text/csv; charset=utf-8').header('content-disposition', `attachment; filename="t5013-${exit.taxYear}-all.csv"`).send(renderT5013Csv(exit));
    });

    files.get('/files/t5013/:distributionId/:recipient', async (request, reply) => {
      const { distributionId, recipient } = params.parse(request.params);
      const exit = await getExitByDistribution(ctx, distributionId);
      const partner = exit.recipients.find((r) => r.commitmentId === (recipient === 'gp' ? null : recipient));
      if (!partner) throw notFound('Partner');
      // ASCII only: header values cannot carry accented names.
      const slug = partner.name.normalize('NFD').replace(/[^\w ]/g, '').trim().replace(/\s+/g, '-').toLowerCase() || 'partner';
      return reply.type('application/pdf').header('content-disposition', `attachment; filename="t5013-${exit.taxYear}-${slug}.pdf"`)
        .send(await renderT5013Pdf(exit, partner));
    });
  });
}
