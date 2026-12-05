import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify';
import { posix } from 'node:path';
import yazl from 'yazl';
import {
  zChmodBody,
  zDeleteBody,
  zMkdirBody,
  zMoveBody,
  zPathQuery,
  zSearchQuery,
  zTextPutBody,
  zThumbQuery,
  zTouchBody,
  zTrashDeleteBody,
  zTrashRestoreBody,
  zUploadQuery,
} from '@deck/shared';
import { auditReq, requireSession, requireSudo, type Services } from '../http/app.js';
import { contentDisposition, rawDisposition } from './mime.js';
import { etagFor, ifRangeAllows, notModified, parseRange } from './range.js';
import { TrashService } from './trash.js';

/** CSP for anything served from the user's files (ADR-0006, ADR-0013). */
const RAW_CSP = "sandbox; default-src 'none'; style-src 'unsafe-inline'";

export function fsRoutes(s: Services): FastifyPluginAsync {
  const files = s.files;
  const trash = new TrashService(files, s.now);

  /** Writes outside SAFE_WRITE_ROOTS need sudo mode (ADR-0005). */
  const requireWrite = (req: FastifyRequest, ...paths: string[]) => {
    requireSession(req);
    if (paths.some((p) => !files.writableWithoutSudo(p))) requireSudo(req, s);
  };

  const plugin: FastifyPluginAsync = async (app) => {
    // Uploads are streamed: leave the body unconsumed for the handler.
    app.addContentTypeParser('application/octet-stream', (_req, _payload, done) => done(null));

    app.get('/api/fs/list', async (req) => {
      requireSession(req);
      return files.list(zPathQuery.parse(req.query).path);
    });

    app.get('/api/fs/stat', async (req) => {
      requireSession(req);
      return files.stat(zPathQuery.parse(req.query).path);
    });

    app.post('/api/fs/mkdir', async (req) => {
      const { path } = zMkdirBody.parse(req.body);
      const p = await files.resolve(path, 'nofollow');
      requireWrite(req, p);
      const made = await files.mkdir(p);
      auditReq(s, req, { action: 'fs.mkdir', target: made });
      return { path: made };
    });

    app.post('/api/fs/touch', async (req) => {
      const { path } = zTouchBody.parse(req.body);
      const p = await files.resolve(path, 'nofollow');
      requireWrite(req, p);
      const made = await files.touch(p);
      auditReq(s, req, { action: 'fs.touch', target: made });
      return { path: made };
    });

    app.post('/api/fs/rename', async (req) => {
      const b = zMoveBody.parse(req.body);
      const from = await files.resolve(b.from, 'nofollow');
      const to = await files.resolve(b.to, 'nofollow');
      requireWrite(req, from, to);
      const r = await files.move(from, to, b.onConflict);
      auditReq(s, req, {
        action: 'fs.move',
        target: r.from,
        detail: { to: r.to, onConflict: b.onConflict },
      });
      return { path: r.to };
    });

    app.post('/api/fs/copy', async (req) => {
      const b = zMoveBody.parse(req.body);
      const to = await files.resolve(b.to, 'nofollow');
      requireWrite(req, to);
      const r = await files.copy(b.from, to, b.onConflict);
      auditReq(s, req, {
        action: 'fs.copy',
        target: r.from,
        detail: { to: r.to, onConflict: b.onConflict },
      });
      return { path: r.to };
    });

    app.post('/api/fs/chmod', async (req) => {
      requireSudo(req, s);
      const b = zChmodBody.parse(req.body);
      const p = await files.chmod(b.path, b.mode);
      auditReq(s, req, { action: 'fs.chmod', target: p, detail: { mode: b.mode.toString(8) } });
      return { path: p };
    });

    app.delete('/api/fs/entry', async (req) => {
      const { path } = zDeleteBody.parse(req.body);
      const p = await files.resolve(path, 'nofollow');
      requireWrite(req, p);
      try {
        const item = await trash.moveToTrash(p);
        auditReq(s, req, { action: 'fs.trash', target: p, detail: { id: item.id } });
        return item;
      } catch (err) {
        auditReq(s, req, { action: 'fs.trash', target: p, result: 'fail' });
        throw err;
      }
    });

    app.post('/api/fs/upload', async (req, reply) => {
      const q = zUploadQuery.parse(req.query);
      const dir = await files.resolve(q.path, 'follow');
      requireWrite(req, dir);
      if (!String(req.headers['content-type'] ?? '').startsWith('application/octet-stream')) {
        return reply
          .code(415)
          .send({ error: 'bad_request', message: 'Send the file as application/octet-stream' });
      }
      const len = req.headers['content-length'] ? Number(req.headers['content-length']) : undefined;
      try {
        const r = await files.upload(
          dir,
          q.name,
          q.overwrite === '1',
          req.raw,
          Number.isFinite(len) ? len : undefined,
        );
        auditReq(s, req, {
          action: 'fs.upload',
          target: r.path,
          detail: { bytes: r.bytes, overwrite: q.overwrite === '1' },
        });
        return r;
      } catch (err) {
        auditReq(s, req, { action: 'fs.upload', target: posix.join(dir, q.name), result: 'fail' });
        // Drain nothing more: close the connection so a huge body is not read to the end.
        reply.header('Connection', 'close');
        throw err;
      }
    });

    const sendRaw = async (
      req: FastifyRequest,
      reply: FastifyReply,
      path: string,
      download: boolean,
    ) => {
      const { st } = await files.openForRead(path);
      const etag = etagFor(st.size, st.mtime);
      const name = posix.basename(path);
      const head = st.size > 0 ? await files.readHead(path, 16) : Buffer.alloc(0);
      const disp = rawDisposition(name, head);
      const inline = disp.inline && !download;
      reply
        .header('Content-Security-Policy', RAW_CSP)
        .header('Cache-Control', 'private, no-cache')
        .header('ETag', etag)
        .header('Last-Modified', new Date(st.mtime * 1000).toUTCString())
        .header('Accept-Ranges', 'bytes')
        .header('Content-Type', disp.type)
        .header('Content-Disposition', contentDisposition(inline ? 'inline' : 'attachment', name));
      const h = req.headers;
      if (
        notModified(
          { ifNoneMatch: h['if-none-match'], ifModifiedSince: h['if-modified-since'] },
          etag,
          st.mtime,
        )
      ) {
        return reply.code(304).send();
      }
      const ifRange = Array.isArray(h['if-range']) ? h['if-range'][0] : h['if-range'];
      const range = ifRangeAllows(ifRange, etag, st.mtime) ? parseRange(h.range, st.size) : null;
      if (range === 'unsatisfiable') {
        return reply.code(416).header('Content-Range', `bytes */${st.size}`).send();
      }
      const sftp = await files.sftp();
      if (range) {
        reply
          .code(206)
          .header('Content-Range', `bytes ${range.start}-${range.end}/${st.size}`)
          .header('Content-Length', String(range.end - range.start + 1));
        return reply.send(sftp.raw.createReadStream(path, { start: range.start, end: range.end }));
      }
      reply.header('Content-Length', String(st.size));
      if (st.size === 0) return reply.send('');
      return reply.send(sftp.raw.createReadStream(path));
    };

    app.get('/api/fs/raw', async (req, reply) => {
      requireSession(req);
      const q = req.query as Record<string, string | undefined>;
      const { path } = zPathQuery.parse(q);
      const resolved = await files.resolve(path, 'follow');
      const download = q.download === '1';
      if (download && !req.headers.range)
        auditReq(s, req, { action: 'fs.download', target: resolved });
      return sendRaw(req, reply, resolved, download);
    });

    app.get('/api/fs/zip', async (req, reply) => {
      requireSession(req);
      const plan = await files.zipPlan(zPathQuery.parse(req.query).path);
      auditReq(s, req, {
        action: 'fs.zip',
        target: plan.root,
        detail: { entries: plan.entries.length },
      });
      const sftp = await files.sftp();
      const zip = new yazl.ZipFile();
      for (const e of plan.entries) {
        const opts = {
          mtime: new Date(e.mtime * 1000),
          mode: e.mode | (e.dir ? 0o040000 : 0o100000),
        };
        if (e.dir) zip.addEmptyDirectory(e.rel, opts);
        else
          zip.addReadStreamLazy(e.rel, { ...opts, size: e.size }, (cb) =>
            cb(null, sftp.raw.createReadStream(e.abs)),
          );
      }
      zip.end();
      const name = `${posix.basename(plan.root) || 'files'}.zip`;
      reply
        .header('Content-Type', 'application/zip')
        .header('Content-Disposition', contentDisposition('attachment', name))
        .header('Content-Security-Policy', RAW_CSP);
      return reply.send(zip.outputStream);
    });

    app.get('/api/fs/text', async (req, reply) => {
      requireSession(req);
      const r = await files.readText(zPathQuery.parse(req.query).path);
      reply.header('ETag', r.etag);
      return r;
    });

    app.put('/api/fs/text', async (req, reply) => {
      const { path } = zPathQuery.parse(req.query);
      const p = await files.resolve(path, 'follow');
      requireWrite(req, p);
      const { content } = zTextPutBody.parse(req.body);
      try {
        const ifMatch = req.headers['if-match'];
        const r = await files.writeText(p, content, Array.isArray(ifMatch) ? ifMatch[0] : ifMatch);
        auditReq(s, req, {
          action: 'fs.write',
          target: r.path,
          detail: { bytes: Buffer.byteLength(content) },
        });
        reply.header('ETag', r.etag);
        return r;
      } catch (err) {
        auditReq(s, req, {
          action: 'fs.write',
          target: p,
          result: 'fail',
          detail: { reason: (err as { code?: string }).code },
        });
        throw err;
      }
    });

    app.get('/api/fs/thumb', async (req, reply) => {
      requireSession(req);
      const q = zThumbQuery.parse(req.query);
      const buf = await s.thumbs.get(q.path, q.size);
      if (!buf) return reply.code(204).send();
      reply.header('Content-Type', 'image/webp').header('Cache-Control', 'private, max-age=300');
      return reply.send(buf);
    });

    app.get('/api/fs/search', async (req) => {
      requireSession(req);
      const q = zSearchQuery.parse(req.query);
      return files.search(q.path, q.q);
    });

    app.get('/api/fs/trash', async (req) => {
      requireSession(req);
      return { trashDir: files.trashDir, items: await trash.list() };
    });

    app.post('/api/fs/trash/restore', async (req) => {
      const b = zTrashRestoreBody.parse(req.body);
      const target = await trash.restoreTarget(b.id);
      requireWrite(req, target);
      const r = await trash.restore(b.id, b.onConflict);
      auditReq(s, req, { action: 'trash.restore', target: r.restoredTo, detail: { id: b.id } });
      return { path: r.restoredTo };
    });

    app.post('/api/fs/trash/delete', async (req) => {
      requireSudo(req, s);
      const b = zTrashDeleteBody.parse(req.body);
      const meta = await trash.deleteForever(b.id);
      auditReq(s, req, { action: 'trash.delete', target: meta.originalPath, detail: { id: b.id } });
      return { ok: true };
    });

    app.post('/api/fs/trash/empty', async (req) => {
      requireSudo(req, s);
      const n = await trash.empty();
      auditReq(s, req, { action: 'trash.empty', detail: { items: n } });
      return { removed: n };
    });
  };
  return plugin;
}
