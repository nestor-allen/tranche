import { TRPCError } from '@trpc/server';
import { getHTTPStatusCodeFromError } from '@trpc/server/http';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { RequestCtx } from './context.ts';
import { notFound } from './errors.ts';
import { id, periodInput } from './inputs.ts';
import { getFiling } from './services/compliance.ts';
import { renderSchedule1Csv } from './schedule1.ts';
import { getExitByDistribution } from './services/exits.ts';
import { getPublishedStatement } from './services/reporting.ts';
import { renderStatementPdf } from './statementPdf.ts';
import { SAMPLE_FILENAME, buildSampleStatement } from './services/sample.ts';
import { renderT5013Csv, renderT5013Pdf } from './tax.ts';

const params = z.object({ distributionId: z.uuid(), recipient: z.union([z.uuid(), z.literal('gp')]) });

/** ASCII only: header values cannot carry accented names. */
const slug = (name: string) => name.normalize('NFD').replace(/[^\w ]/g, '').trim().replace(/\s+/g, '-').toLowerCase() || 'partner';

/** Plain GET routes, because browsers download files from links. */
export function registerDownloads(app: FastifyInstance, requestContext: (req: FastifyRequest, res: FastifyReply) => Promise<RequestCtx>): void {
  const signedIn = async (req: FastifyRequest, res: FastifyReply) => {
    const ctx = await requestContext(req, res);
    if (!ctx.user) throw new TRPCError({ code: 'UNAUTHORIZED', message: 'Sign in to continue' });
    res.header('cache-control', 'private, no-store');
    return { ctx, user: ctx.user };
  };
  const asAdmin = async (req: FastifyRequest, res: FastifyReply) => {
    const { ctx, user } = await signedIn(req, res);
    if (user.role !== 'ADMIN') throw notFound('File');
    return ctx;
  };

  app.register(async (files) => {
    files.setErrorHandler((error, request, reply) => {
      if (error instanceof z.ZodError) return reply.code(404).type('text/plain').send('Not found');
      if (error instanceof TRPCError) return reply.code(getHTTPStatusCodeFromError(error)).type('text/plain').send(error.message);
      request.log.error(error);
      return reply.code(500).type('text/plain').send('Something went wrong on the server');
    });

    files.get('/files/sample-statement.csv', async (request, reply) => {
      const ctx = await asAdmin(request, reply);
      if (!ctx.demoMode) throw notFound('File');
      const csv = await buildSampleStatement(ctx);
      return reply.type('text/csv; charset=utf-8').header('content-disposition', `attachment; filename="${SAMPLE_FILENAME}"`).send(csv);
    });

    files.get('/files/t5013/:distributionId/all.csv', async (request, reply) => {
      const ctx = await asAdmin(request, reply);
      const exit = await getExitByDistribution(ctx, params.shape.distributionId.parse((request.params as { distributionId: string }).distributionId));
      return reply.type('text/csv; charset=utf-8').header('content-disposition', `attachment; filename="t5013-${exit.taxYear}-all.csv"`).send(renderT5013Csv(exit));
    });

    files.get('/files/t5013/:distributionId/:recipient', async (request, reply) => {
      const { ctx, user } = await signedIn(request, reply);
      const { distributionId, recipient } = params.parse(request.params);
      const exit = await getExitByDistribution(ctx, distributionId);
      const partner = exit.recipients.find((r) => r.commitmentId === (recipient === 'gp' ? null : recipient));
      if (!partner || (user.role !== 'ADMIN' && partner.investorId !== user.investorId)) throw notFound('Partner');
      return reply.type('application/pdf').header('content-disposition', `attachment; filename="t5013-${exit.taxYear}-${slug(partner.name)}.pdf"`)
        .send(await renderT5013Pdf(exit, partner));
    });

    files.get('/files/compliance/:id/schedule-1.csv', async (request, reply) => {
      const ctx = await asAdmin(request, reply);
      const { report } = await getFiling(ctx, id.parse(request.params).id);
      return reply.type('text/csv; charset=utf-8').header('content-disposition', `attachment; filename="schedule-1-${slug(report.issuer)}.csv"`).send(renderSchedule1Csv(report));
    });

    files.get('/files/reports/:periodEnd/:investorId', async (request, reply) => {
      const { ctx, user } = await signedIn(request, reply);
      const { periodEnd, investorId } = periodInput.extend({ investorId: z.uuid() }).parse(request.params);
      if (user.role !== 'ADMIN' && user.investorId !== investorId) throw notFound('Report');
      const { statement, publishedAt } = await getPublishedStatement(ctx, periodEnd, investorId);
      return reply.type('application/pdf').header('content-disposition', `attachment; filename="report-${periodEnd}-${slug(statement.investorName)}.pdf"`)
        .send(await renderStatementPdf(statement, periodEnd, publishedAt));
    });
  });
}
