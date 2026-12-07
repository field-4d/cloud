import fs from 'node:fs';
import path from 'node:path';
const slug = text => text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 130);

export default class EvidenceReporter {
  constructor(options) { this.output = options.output; this.rows = []; }
  onBegin() { fs.mkdirSync(path.join(this.output, 'videos'), { recursive: true }); }
  onTestEnd(test, result) {
    const project = test.parent.project()?.name || 'unknown';
    const title = test.titlePath().slice(2).join(' / ');
    const videos = [];
    let number = 0;
    for (const attachment of [...result.attachments]) {
      if (attachment.contentType !== 'video/webm' || !attachment.path || !fs.existsSync(attachment.path)) continue;
      const name = slug(project) + '__' + slug(title) + '__' + result.status + '__attempt-' + (result.retry + 1) + '__page-' + (++number) + '.webm';
      const dest = path.join(this.output, 'videos', name);
      fs.copyFileSync(attachment.path, dest);
      videos.push('videos/' + name);
      result.attachments.push({ name: 'Descriptive video ' + number, path: dest, contentType: 'video/webm' });
    }
    this.rows.push({ project, title, file: path.basename(test.location.file), line: test.location.line,
      status: result.status, expectedStatus: test.expectedStatus, durationMs: result.duration, retry: result.retry,
      errors: result.errors.map(error => ({ message: error.message, stack: error.stack })),
      annotations: test.annotations, videos });
    fs.writeFileSync(path.join(this.output, 'attempts.json'), JSON.stringify(this.rows, null, 2) + '\n');
  }
  onEnd(result) {
    fs.writeFileSync(path.join(this.output, 'run-status.json'), JSON.stringify({ status: result.status, finishedUtc: new Date().toISOString(), attempts: this.rows.length,
      counts: this.rows.reduce((counts, row) => ({ ...counts, [row.status]: (counts[row.status] || 0) + 1 }), {}) }, null, 2) + '\n');
  }
}
