import { execFile } from 'node:child_process';
import { createReadStream } from 'node:fs';
import { readFile, mkdtemp, writeFile, unlink, rmdir, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const directory = resolve(process.argv[2] || '../nature-eq-local/chord-library');
const port = Number(process.env.NATURE_EQ_PORT || 4317);
const origin = 'http://127.0.0.1:' + port;
const manifest = JSON.parse(await readFile(join(directory, 'library.json'), 'utf8'));
const entries = new Map(manifest.map(item => [item.id, item]));
const staticFiles = new Map([
  ['/', ['review.html', 'text/html; charset=utf-8']],
  ['/review.css', ['review.css', 'text/css; charset=utf-8']],
  ['/review.js', ['review.js', 'text/javascript; charset=utf-8']]
]);
const cli = fileURLToPath(new URL('./cli.mjs', import.meta.url));
const execute = promisify(execFile);
let rendering = false;

function respond(response, status, type, body) {
  response.writeHead(status, {
    'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'self'; media-src 'self' blob:; object-src 'none'; frame-ancestors 'none'"
  });
  response.end(body);
}

function json(response, status, data) {
  respond(response, status, 'application/json', JSON.stringify(data));
}

async function renderEdit(request, response, item) {
  if (request.headers.origin !== origin || request.headers['content-type'] !== 'application/json') {
    return json(response, 403, { error: 'Open the review page at ' + origin + '.' });
  }
  if (rendering) return json(response, 409, { error: 'A preview is already rendering.' });
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > 16000) {
      return json(response, 413, { error: 'The recipe is too large.' });
    }
    chunks.push(chunk);
  }
  if (rendering) return json(response, 409, { error: 'A preview is already rendering.' });
  const { recipe, solo } = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  if (solo !== undefined && !Number.isInteger(solo)) {
    return json(response, 400, { error: 'Choose a valid band to solo.' });
  }
  rendering = true;
  let folder;
  try {
    folder = await mkdtemp(join(tmpdir(), 'frequentzs-review-'));
    const recipeFile = join(folder, 'recipe.json');
    const waveFile = join(folder, 'edit.wav');
    await writeFile(recipeFile, JSON.stringify(recipe));
    const args = [cli, 'render', '--input', join(directory, item.sourceFile), '--recipe', recipeFile,
      '--start', String(item.start), '--duration', String(item.duration), '--output', waveFile];
    if (solo !== undefined) args.push('--solo', String(solo));
    const { stdout } = await execute(process.execPath, args, { windowsHide: true, timeout: 15000 });
    const { peakDbfs, rmsDbfs } = JSON.parse(stdout).outputs[0];
    response.setHeader('X-Peak-Dbfs', String(peakDbfs));
    response.setHeader('X-Rms-Dbfs', String(rmsDbfs));
    respond(response, 200, 'audio/wav', await readFile(waveFile));
  } catch (error) {
    let message = 'Could not render the preview.';
    if (error.stderr) {
      try { message = JSON.parse(error.stderr).error; } catch { /* Keep the concise default. */ }
    }
    json(response, 422, { error: message });
  } finally {
    rendering = false;
    if (folder) {
      await Promise.allSettled(['recipe.json', 'edit.wav'].map(name => unlink(join(folder, name))));
      await rmdir(folder).catch(() => {});
    }
  }
}

createServer(async (request, response) => {
  try {
    if (request.headers.host !== new URL(origin).host) {
      return json(response, 403, { error: 'Use ' + origin + '.' });
    }
    const pathname = new URL(request.url, origin).pathname;
    if (request.method === 'GET' && staticFiles.has(pathname)) {
      const [name, type] = staticFiles.get(pathname);
      return respond(response, 200, type, await readFile(new URL(name, import.meta.url)));
    }
    if (request.method === 'GET' && pathname === '/library.json') return json(response, 200, manifest);
    const parts = pathname.match(/^\/(audio|render)\/([a-z]+)(?:\/(dry|chord|matched|before|warm|loop|full))?$/);
    const item = parts && entries.get(parts[2]);
    if (item && request.method === 'POST' && parts[1] === 'render' && !parts[3]) {
      return await renderEdit(request, response, item);
    }
    if (item && request.method === 'GET' && parts[1] === 'audio' && parts[3]) {
      const names = { chord: item.chordFile, dry: item.dryFile, matched: item.matchFile,
        before: item.fireComparison?.before, warm: item.fireComparison?.after,
        loop: item.loop?.preview, full: item.loop?.full };
      const name = names[parts[3]];
      if (!name) return json(response, 404, { error: 'That audition is unavailable.' });
      const path = join(directory, name);
      if (parts[3] === 'full') {
        const { size } = await stat(path);
        response.writeHead(200, { 'Content-Type': 'audio/flac', 'Content-Length': size,
          'Content-Disposition': 'attachment', 'X-Content-Type-Options': 'nosniff' });
        const stream = createReadStream(path);
        stream.on('error', () => response.destroy());
        response.on('close', () => stream.destroy());
        return stream.pipe(response);
      }
      return respond(response, 200, 'audio/wav', await readFile(path));
    }
    return json(response, 404, { error: 'Not found.' });
  } catch {
    if (!response.headersSent) json(response, 400, { error: 'Could not read the request.' });
  }
}).listen(port, '127.0.0.1', () => process.stdout.write(origin + '\n'));
